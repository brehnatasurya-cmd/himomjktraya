const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { createServer, getStaticPath } = require("../server");

function request(server, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: server.address().port, path: pathname, ...options }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

test("melindungi file privat dan hanya mengizinkan aset statis", () => {
  assert.equal(getStaticPath("/data/messages.json"), null);
  assert.equal(getStaticPath("/server.js"), null);
  assert.equal(getStaticPath("/test/server.test.js"), null);
  assert.equal(getStaticPath("/%2e%2e/server.js"), null);
  assert.match(getStaticPath("/index.html"), /index\.html$/);
});

test("menyediakan API dan menolak payload dengan content type yang salah", async (t) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const [news, stats, privateFile, invalidMessage] = await Promise.all([
    request(server, "/api/news"),
    request(server, "/api/stats"),
    request(server, "/data/messages.json"),
    request(server, "/api/messages", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "pesan" })
  ]);

  assert.equal(news.status, 200);
  assert.equal(JSON.parse(news.body).length, 3);
  assert.equal(stats.status, 200);
  assert.equal(JSON.parse(stats.body).period, "2026/2027");
  assert.equal(privateFile.status, 403);
  assert.equal(invalidMessage.status, 415);
});
