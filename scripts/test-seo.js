const assert = require("assert");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const root = path.resolve(__dirname, "..");
const productId = "seo-test-product";
const productRow = {
  id: productId,
  slug: productId,
  name: "SEO Test Product",
  category: "Workspace Accessories",
  image_url: "/assets/brand/avelixlink-mark.png",
  description: "Everyday wrist support & desk comfort.",
  detail_description: "A raised profile for <desk use> & support.",
  status: "active",
  seo_title: "SEO Test Product | AvelixLink",
  meta_description: "A server-rendered product description for crawler verification.",
  keywords: ["seo test", "workspace accessory"],
  functions: [],
  scenarios: [],
  markets: [],
  tags: [],
  specs: {},
  created_at: "2026-09-01T00:00:00.000Z",
  updated_at: "2026-09-18T00:00:00.000Z",
};

const draftProduct = { ...productRow, id: "not-yet-live", slug: "not-yet-live", name: "Hidden draft fixture", status: "draft" };

const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });

const close = (server) => new Promise((resolve) => server.close(resolve));

const reservePort = async () => {
  const server = http.createServer();
  const port = await listen(server);
  await close(server);
  return port;
};

const waitForHealth = async (origin, child) => {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Application server exited before becoming ready (code ${child.exitCode}).`);
    }
    try {
      const response = await fetch(`${origin}/health`);
      if (response.status === 200) {
        return;
      }
    } catch (error) {
      // The listener may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Application server did not become ready in time.");
};

const mockSupabase = http.createServer((request, response) => {
  const requestUrl = new URL(request.url, "http://127.0.0.1");
  const table = requestUrl.pathname.split("/").filter(Boolean).pop();
  let payload = [];

  if (table === "products") {
    const productFilter = requestUrl.searchParams.get("id") || "";
    payload = [productRow, draftProduct].filter((row) => !productFilter || productFilter.includes(row.id));
  } else if (table === "website_settings") {
    payload = [{
      id: 1,
      brand_name: "AvelixLink",
      browser_title: "AvelixLink | Premium Workspace Innovation",
      seo_canonical_base_url: "https://avelixlink.onrender.com",
      seo_allow_indexing: true,
      seo_meta_description: "AvelixLink SEO integration test.",
    }];
  } else if (table === "app_settings") {
    payload = [{ id: 1, platform_name: "AvelixLink", system_config: "" }];
  }

  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify(payload));
});

(async () => {
  const supabasePort = await listen(mockSupabase);
  const appPort = await reservePort();
  const origin = `http://127.0.0.1:${appPort}`;
  let logs = "";
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(appPort),
      NODE_ENV: "test",
      SUPABASE_URL: `http://127.0.0.1:${supabasePort}`,
      SUPABASE_SECRET_KEY: "seo-test-key",
      ADMIN_SESSION_SECRET: "seo-test-session-secret",
      CRYPTO_MONITOR_ENABLED: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => { logs += chunk.toString(); });
  child.stderr.on("data", (chunk) => { logs += chunk.toString(); });

  try {
    await waitForHealth(origin, child);

    const homepage = await fetch(`${origin}/`);
    assert.strictEqual(homepage.status, 200);
    assert.match(await homepage.text(), /<meta name="robots" content="index,follow">/i);

    const robots = await fetch(`${origin}/robots.txt`);
    assert.strictEqual(robots.status, 200);
    assert.match(robots.headers.get("content-type") || "", /^text\/plain/i);
    const robotsBody = await robots.text();
    assert.match(robotsBody, /Allow: \//);
    assert.doesNotMatch(robotsBody, /Disallow: \/\s*(?:\r?\n|$)/);
    assert.match(robotsBody, /Sitemap: https:\/\/avelixlink\.com\/sitemap\.xml/);

    const sitemap = await fetch(`${origin}/sitemap.xml`);
    assert.strictEqual(sitemap.status, 200);
    assert.match(sitemap.headers.get("content-type") || "", /^application\/xml/i);
    const sitemapBody = await sitemap.text();
    assert.match(sitemapBody, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    assert.match(sitemapBody, new RegExp(`https://avelixlink\\.com/detail\\?id=${productId}`));
    assert.doesNotMatch(sitemapBody, /onrender\.com|localhost|127\.0\.0\.1/i);

    assert.doesNotMatch(sitemapBody, /not-yet-live/);
    const catalog = await fetch(`${origin}/products`);
    assert.strictEqual(catalog.status, 200);
    const catalogBody = await catalog.text();
    assert.match(catalogBody, new RegExp(`<a class="product-card-title-link" href="/detail\\?id=${productId}">SEO Test Product</a>`));
    assert.match(catalogBody, /Everyday wrist support &amp; desk comfort\./);
    assert.doesNotMatch(catalogBody, /Hidden draft fixture|not-yet-live/);

    const product = await fetch(`${origin}/detail?id=${productId}`);
    assert.strictEqual(product.status, 200);
    const productBody = await product.text();
    assert.match(productBody, /<title>SEO Test Product \| AvelixLink<\/title>/i);
    assert.match(productBody, new RegExp(`<link rel="canonical" href="https://avelixlink\\.com/detail\\?id=${productId}">`, "i"));
    assert.match(productBody, /<meta name="robots" content="index,follow">/i);
    assert.match(productBody, new RegExp(`<meta property="og:url" content="https://avelixlink\\.com/detail\\?id=${productId}">`, "i"));

    assert.match(productBody, /<h1>SEO Test Product<\/h1>/);
    assert.match(productBody, /A raised profile for &lt;desk use&gt; &amp; support\./);
    assert.match(productBody, /<img src="\/assets\/brand\/avelixlink-mark\.png" alt="SEO Test Product"/);
    const draft = await fetch(`${origin}/detail?id=${draftProduct.id}`);
    assert.strictEqual(draft.status, 404);
    assert.strictEqual(draft.headers.get("x-robots-tag"), "noindex");
    const headMissing = await fetch(`${origin}/detail?id=missing-product`, { method: "HEAD" });
    assert.strictEqual(headMissing.status, 404);
    assert.strictEqual(await headMissing.text(), "");

    const missingProduct = await fetch(`${origin}/detail?id=missing-product`);
    assert.strictEqual(missingProduct.status, 404);
    assert.strictEqual(missingProduct.headers.get("x-robots-tag"), "noindex");

    const missingPage = await fetch(`${origin}/this-page-definitely-does-not-exist-928374`);
    assert.strictEqual(missingPage.status, 404);

    const detailAlias = await fetch(`${origin}/detail.html?id=${productId}`, { redirect: "manual" });
    assert.strictEqual(detailAlias.status, 301);
    assert.strictEqual(detailAlias.headers.get("location"), `/detail?id=${productId}`);

    const collectionAlias = await fetch(`${origin}/collections`, { redirect: "manual" });
    assert.strictEqual(collectionAlias.status, 301);
    assert.strictEqual(collectionAlias.headers.get("location"), "/products");

    await close(mockSupabase);

    const fallbackRobots = await fetch(`${origin}/robots.txt`);
    assert.strictEqual(fallbackRobots.status, 200);
    assert.match(await fallbackRobots.text(), /Sitemap: https:\/\/avelixlink\.com\/sitemap\.xml/);

    const fallbackSitemap = await fetch(`${origin}/sitemap.xml`);
    assert.strictEqual(fallbackSitemap.status, 200);
    assert.match(await fallbackSitemap.text(), new RegExp(`https://avelixlink\\.com/detail\\?id=${productId}`));

    console.log("SEO integration checks passed.");
  } catch (error) {
    if (logs) {
      process.stderr.write(logs);
    }
    throw error;
  } finally {
    if (mockSupabase.listening) {
      await close(mockSupabase);
    }
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    const pidFile = path.join(root, ".server.pid");
    if (fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8").trim() === String(child.pid)) {
      fs.unlinkSync(pidFile);
    }
  }
})().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exit(1);
});
