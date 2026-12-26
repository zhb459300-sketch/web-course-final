"""Six extra live orders for controlled EDF/nearby comparison; completes only those orders."""
import importlib.util
spec=importlib.util.spec_from_file_location('live_workflow',__file__.replace('live-recommendation.py','live-workflow.py'))
t=importlib.util.module_from_spec(spec);spec.loader.exec_module(t)
import datetime,json,pathlib
u=t.Client('student','user');m=t.Client('logistics','logistics');w=t.Client('electrician','logistics')
results=[]
def travel(a,b):return (abs((a-1)//5-(b-1)//5)+abs((a-1)%5-(b-1)%5))*5
for scenario in ['loose','tight','emergency']:
 pos=w.call('/auth/session')['building'];far=max(range(1,16),key=lambda b:travel(pos,b));ids=[]
 for k,b in enumerate([far,pos]):
  id=u.call('/work-orders','POST',{'title':f'[推荐对照 {t.run}] {scenario}-{k}','description':'仅用于EDF与就近对照验证','category':'电气','building':b,'room':'101'},201)['id'];ids.append(id)
  minutes=(travel(pos,far)+5+10) if scenario=='tight' and k==0 else 360+k*60
  m.call(f'/work-orders/{id}/reviews','POST',{'approved':True,'deadlineAt':(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(minutes=minutes)).isoformat(),'durationMinutes':5,'emergency':scenario=='emergency' and k==0,'note':'推荐算法对照实验'},201)
 plan=w.call('/dispatch-plan')[0]['sequence'];ordered=[s['id'] for s in plan if s['id'] in ids]
 expected=[ids[1],ids[0]] if scenario=='loose' else ids
 results.append({'scenario':scenario,'startBuilding':pos,'farBuilding':far,'orders':ids,'expected':expected,'actual':ordered,'pass':ordered==expected,'plan':plan})
 # Complete in recommendation order; no real travel time is measured.
 for id in ordered:
  w.call(f'/work-orders/{id}/acceptances','POST',expected=201);w.call(f'/work-orders/{id}/repair-records','POST',{'note':'对照实验完成'},201);u.call(f'/work-orders/{id}/confirmations','POST',{'resolved':True,'note':'对照实验确认'},201)
pathlib.Path('docs/test-results/recommendation-comparison.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps([{'scenario':x['scenario'],'pass':x['pass'],'actual':x['actual']} for x in results]))
