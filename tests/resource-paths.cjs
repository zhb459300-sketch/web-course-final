const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../frontend");
for (const name of ["index.html", "app.js", "style.css"]) {
  const content = fs.readFileSync(path.join(root, name), "utf8");
  assert.doesNotMatch(
    content,
    /(?:^|[\s"'=(])[A-Za-z]:[\\/]|file:\/\/|https?:\/\/(?:localhost|127\.0\.0\.1)/,
    name,
  );
  assert.doesNotMatch(
    content.replace('href="https://beian.miit.gov.cn/"','href="/备案查询"'),
    /@import|https?:\/\//,
    `unexpected external dependency in ${name}`,
  );
  if (name === "index.html")
    for (const match of content.matchAll(/(?:src|href)="([^"?#]+)"/g)) {
      if (/\.(css|js|png|svg|woff2?)$/.test(match[1]))
        assert.ok(fs.existsSync(path.join(root, match[1])), match[1]);
    }
}
assert.ok(
  !fs.existsSync(
    path.resolve(
      __dirname,
      "../backend/src/main/java/edu/campus/repair/view/PageView.java",
    ),
  ),
);
console.log(
  "PASS: independent frontend, referenced files exist, no disk paths or external asset dependencies.",
);
