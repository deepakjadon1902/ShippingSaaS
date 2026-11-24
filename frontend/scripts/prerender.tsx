import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router";
import { PublicSite } from "../src/pages/marketing/PublicSite";
import { publicPages, publicTitle } from "../src/pages/marketing/content";
import { canonicalOrigin } from "../src/pages/marketing/metadata";

const output = resolve(process.argv[2] ?? "dist");
const template = await readFile(resolve(output, "index.html"), "utf8");
const paths = Object.keys(publicPages) as (keyof typeof publicPages)[];
const escape = (value: string) => value.replace(/[&"<>]/g, (char) =>
  ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[char] ?? char);

await writeFile(resolve(output, "spa.html"), template);
for (const path of paths) {
  const content = renderToString(<StaticRouter location={path}><PublicSite path={path} /></StaticRouter>);
  const html = template
    .replace(/<title>.*?<\/title>/, `<title>${escape(publicTitle(path))}</title>`)
    .replace('name="robots" content="noindex"', 'name="robots" content="index,follow"')
    .replace('name="description" content=""', `name="description" content="${escape(publicPages[path][1])}"`)
    .replace("</head>", `<link rel="canonical" href="${canonicalOrigin}${path}" /></head>`)
    .replace('<div id="root"></div>', () => `<div id="root" data-public-path="${path}">${content}</div>`);
  const directory = resolve(output, `.${path}`);
  await mkdir(directory, { recursive: true });
  await writeFile(resolve(directory, "index.html"), html);
}
await writeFile(resolve(output, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths
    .map((path) => `\n  <url><loc>${canonicalOrigin}${path}</loc></url>`).join("")}\n</urlset>\n`);
