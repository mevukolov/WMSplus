const fs=require('node:fs'),crypto=require('node:crypto');
const envelope=JSON.parse(fs.readFileSync(0,'utf8'));
const data=Buffer.from(envelope.payload,'base64');
if(!crypto.verify(null,data,fs.readFileSync(__dirname+'/public.pem'),Buffer.from(envelope.signature,'base64')))process.exit(1);
process.stdout.write(data);
