const sharp=require('sharp');
const [out,size,...files]=process.argv.slice(2);const n=+size;
(async()=>{const tiles=await Promise.all(files.map(f=>sharp(f).flatten({background:'#e9e6f2'}).resize(n,n,{fit:'contain',background:'#e9e6f2'}).toBuffer()));
await sharp({create:{width:n*files.length,height:n,channels:3,background:'#fff'}}).composite(tiles.map((input,i)=>({input,left:i*n,top:0}))).jpeg({quality:88}).toFile(out)})()
