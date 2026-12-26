"""Explicitly authorized live experiment: creates 20 labelled orders; never edits existing orders.
Set LIVE_TEST_PASSWORD. Uses existing demonstration accounts; no credential is recorded.
"""
import os,json,urllib.request,urllib.error,http.cookiejar,datetime,concurrent.futures,pathlib,re
BASE=os.environ.get('BASE_URL','https://cqhisbigsb.cn')
PASSWORD=os.environ['LIVE_TEST_PASSWORD']
run=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
report={'run':run,'base':BASE,'checks':[],'orders':[],'recommendations':[]}
if os.environ.get('RESUME_REPORT'):
 report=json.loads(pathlib.Path(os.environ['RESUME_REPORT']).read_text(encoding='utf-8'));run=report['run']
def check(name,condition):
 report['checks'].append({'name':name,'pass':bool(condition)})
 if not condition: print('FAIL:',name,flush=True)
class Client:
 def __init__(self,username=None,portal=None):
  self.op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()));self.token=''
  self.token=self.call('/auth/csrf')['token']
  if username:self.me=self.call('/auth/'+portal+'/sessions','POST',{'username':username,'password':PASSWORD})
 def call(self,path,method='GET',body=None,expected=200):
  req=urllib.request.Request(BASE+'/api/v1'+path,method=method,headers={'Content-Type':'application/json','X-CSRF-Token':self.token},data=None if body is None else json.dumps(body).encode())
  try:
   with self.op.open(req,timeout=20) as r:code=r.status;data=r.read()
  except urllib.error.HTTPError as e:code=e.code;data=e.read()
  if expected is None:return code
  if code!=expected:raise RuntimeError(f'{method} {path}: {code} {data[:180]!r}')
  return json.loads(data) if data else None
def main():
 u=Client('student','user');m=Client('logistics','logistics')
 workers={n:Client(n,'logistics') for n in ['electrician','plumber','general']}
 for n,w in workers.items():
  if w.call('/work-orders?status=IN_PROGRESS'):raise RuntimeError(n+' has pre-existing active work; stopped without changing it')
 Client().call('/work-orders',expected=401)
 check('匿名API拒绝',True)
 # Complete all labels even if execution is interrupted, by persisting IDs after each creation.
 for i in range(len(report['orders']),20):
  building=(i*7)%15+1;room=f'{i%4+1}00' if i%3==0 else f'{i%4+1}0{i%5+1}'
  cat='电气' if i%2==0 else '水务'
  id=u.call('/work-orders','POST',{'title':f'[自动实验 {run}] 第{i+1:02d}单','description':'授权多角色流程验证，虚构数据，请勿作为真实故障处理。','category':cat,'building':building,'room':room},201)['id']
  item={'id':id,'building':building,'room':room,'category':cat,'approved':i%5!=4};report['orders'].append(item);save()
  deadline=datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(hours=8+i)
  m.call(f'/work-orders/{id}/reviews','POST',{'approved':item['approved'],'deadlineAt':deadline.isoformat(),'durationMinutes':5,'emergency':False,'note':'实验审核通过' if item['approved'] else '实验驳回：故障信息不充分，模拟拒绝案例'},201)
  print('reviewed',id,item['approved'],flush=True)
 # Independently verify each recommendation's unique IDs, eligibility, grid travel and deadline arithmetic.
 plans={}
 for n,w in workers.items():
  p=w.call('/dispatch-plan')[0];plans[n]=p;pos=int(w.me['building']);previous=None;seen=set()
  for step in p['sequence']:
   order=u.call('/work-orders/'+str(step['id']))
   check(f'{n}推荐无重复#{step["id"]}',step['id'] not in seen);seen.add(step['id'])
   check(f'{n}推荐技能#{step["id"]}',n=='general' or order['category']==w.me['skill'])
   b=order['building'];travel=(abs((pos-1)//5-(b-1)//5)+abs((pos-1)%5-(b-1)%5))*5
   check(f'{n}网格路程#{step["id"]}',step['travelMinutes']==travel)
   finish=datetime.datetime.fromisoformat(re.sub(r'(\.\d{6})\d+',r'\1',step['finish']).replace('Z','+00:00'))
   if previous:check(f'{n}累计工时#{step["id"]}',abs((finish-previous).total_seconds()-(travel+order['duration_minutes'])*60)<1)
   previous=finish;pos=b
  report['recommendations'].append({'worker':n,'plan':p})
 # One controlled race on a newly created electric order.
 approved=[x for x in report['orders'] if x['approved']]
 race=approved[0]
 with concurrent.futures.ThreadPoolExecutor(2) as pool:
  results=list(pool.map(lambda w:w.call(f'/work-orders/{race["id"]}/acceptances','POST',expected=None),[workers['electrician'],workers['general']]))
 check('同单并发接单仅一人成功',results.count(201)==1 and all(x in [201,403,409] for x in results))
 assigned=u.call(f'/work-orders/{race["id"]}')['assignee_id'];winner=next(w for w in workers.values() if w.me['id']==assigned)
 for index,item in enumerate(approved):
  id=item['id'];w=winner if index==0 else workers['general' if index%3==0 else ('electrician' if item['category']=='电气' else 'plumber')]
  if index:
   w.call(f'/work-orders/{id}/acceptances','POST',expected=201)
  check(f'用户不能审核#{id}',u.call(f'/work-orders/{id}/reviews','POST',{'approved':False,'note':'越权测试'},None)==403)
  other=next((x for x in approved if x['id']!=id and u.call('/work-orders/'+str(x['id']))['status']=='PENDING_ASSIGNMENT'),None)
  if other and (w.me['skill']=='综合' or other['category']==w.me['skill']):
   check(f'不可同时维修两单#{id}',w.call(f'/work-orders/{other["id"]}/acceptances','POST',expected=None)==409)
  w.call(f'/work-orders/{id}/repair-records','POST',{'note':'实验模拟跨楼到达并完成维修，不代表真实耗时'},201)
  check(f'完成后位置更新#{id}',w.call('/auth/session')['building']==item['building'])
  if index in [2,7]:
   u.call(f'/work-orders/{id}/confirmations','POST',{'resolved':False,'note':'模拟返修'},201)
   w.call(f'/work-orders/{id}/acceptances','POST',expected=201)
   w.call(f'/work-orders/{id}/repair-records','POST',{'note':'第二次维修完成'},201)
  u.call(f'/work-orders/{id}/confirmations','POST',{'resolved':True,'note':'实验确认已解决'},201)
  u.call(f'/work-orders/{id}/evaluations','POST',{'rating':5,'note':'实验验证评价'},201)
  check(f'重复评价拒绝#{id}',u.call(f'/work-orders/{id}/evaluations','POST',{'rating':5,'note':'重复'},None)==409)
  check(f'工单闭环#{id}',u.call('/work-orders/'+str(id))['status']=='COMPLETED');print('completed',id,flush=True);save()
 for item in report['orders']:
  item['finalStatus']=u.call('/work-orders/'+str(item['id']))['status']
  if not item['approved']:check(f'拒绝工单不可接#{item["id"]}',workers['general'].call(f'/work-orders/{item["id"]}/acceptances','POST',expected=None) in [403,409])
 save();print('TOTAL',len(report['checks']),'FAILED',sum(not c['pass'] for c in report['checks']),flush=True)
def save():
 pathlib.Path('docs/test-results').mkdir(parents=True,exist_ok=True)
 pathlib.Path('docs/test-results/live-'+run+'.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
if __name__=='__main__':
 try:main()
 finally:save()
