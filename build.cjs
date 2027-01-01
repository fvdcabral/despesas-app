// Gera o index.html a partir de src/app.jsx + src/template.html
// Uso: npm i esbuild (uma vez) && node build.cjs
const fs = require("fs");
const esbuild = require("esbuild");
const src = fs.readFileSync("src/app.jsx", "utf8");
const out = esbuild.transformSync(src, {
  loader: "jsx", jsx: "transform", target: "es2020", minify: true, legalComments: "none",
});
if (/<\/script/i.test(out.code)) throw new Error("código contém </script");
const tpl = fs.readFileSync("src/template.html", "utf8");
fs.writeFileSync("index.html", tpl.replace("/*APP*/", () => out.code));
console.log("index.html gerado:", (fs.statSync("index.html").size / 1024).toFixed(1), "KB");
