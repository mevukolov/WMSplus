
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const NOTIFIER_SECRET = Deno.env.get("MOBILE_VIOLATION_NOTIFIER_SECRET") || "";
const VAPID_PUBLIC_KEY = Deno.env.get("WEB_PUSH_VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE_KEY = Deno.env.get("WEB_PUSH_VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("WEB_PUSH_VAPID_SUBJECT") || "mailto:wmsplus@wb.ru";

const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function sameSecret(request: Request) {
  const supplied = request.headers.get("x-mobile-notifier-secret") || "";
  return Boolean(NOTIFIER_SECRET) && supplied === NOTIFIER_SECRET;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json(405, { ok: false, error: "Method not allowed." });
  if (!sameSecret(request)) return json(401, { ok: false, error: "Unauthorized." });
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return json(503, { ok: false, error: "Web Push is not configured." });
  }
  const {id} = await request.json();
  const {data:event} = await adminClient.from("report_alerts").select("body").eq("id",id).single();
  if (!event) return json(404,{ok:false});
  const {data:subs,error} = await adminClient.from("report_subscribers").select("uid");
  if(error) return json(500,{ok:false});
  if(!subs.length) return json(200,{sent:0});
  const {data:users} = await adminClient.from("users").select("auth_uid").in("auth_uid",subs.map(s=>s.uid))
      .contains("accesses",["mobile_server_auth","mobile_app"]);
  if(!users?.length) return json(200,{sent:0});
  const {data:devices} = await adminClient.from("wms_web_push_subscriptions").select("id,endpoint,p256dh,auth").in("auth_uid",users.map(u=>u.auth_uid));
  webpush.setVapidDetails(VAPID_SUBJECT,VAPID_PUBLIC_KEY,VAPID_PRIVATE_KEY);
  let sent=0;
  await Promise.allSettled((devices||[]).map(async d=>{
    const url=new URL(d.endpoint);
    if(url.protocol!=="https:" || !/^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)$/.test(url.hostname)) return;
    try {
      await webpush.sendNotification({endpoint:d.endpoint,keys:{auth:d.auth,p256dh:d.p256dh}},
        JSON.stringify({title:"Reports Edge",body:event.body,tag:id,url:"/#devices"}),{TTL:900});
      sent++;
    } catch(e) {
      if([404,410].includes(Number((e as {statusCode?:number}).statusCode))) await adminClient.from("wms_web_push_subscriptions").delete().eq("id",d.id);
    }
  }));
  return json(200,{sent});
});
