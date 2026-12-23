import {mkdir,copyFile,readFile,writeFile} from "node:fs/promises";
const root=new URL("../",import.meta.url),out=new URL("./public/",import.meta.url);
await mkdir(out,{recursive:true});
for(const file of ["index.html","manifest.webmanifest","icon.svg","sw.js"])await copyFile(new URL(file,root),new URL(file,out));
const html=await readFile(new URL("index.html",out),"utf8");if(!html.includes("/auth/session"))throw new Error("Long-term frontend is missing");
console.log("WolfTime static assets ready");