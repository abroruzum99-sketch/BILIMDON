import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const KEY = KEYS.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const BOT = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const CHANNEL_ID = Deno.env.get("CHANNEL_ID") ?? "@Bilimdon_Quiz_UZ";
const CF_ACCOUNT = Deno.env.get("CLOUDFLARE_ACCOUNT_ID") ?? "";
const CF_TOKEN = Deno.env.get("CLOUDFLARE_API_TOKEN") ?? "";
const db = createClient(SUPABASE_URL, KEY);
const quizDb = createClient(SUPABASE_URL, KEY).schema("bilimdon");

const DIRECTORIES = [
  "https://telegramsearchengine.com/directory/uzbekistan",
  "https://telegramkiosk.com/uz/country/uzbekistan/",
  "https://www.teleadda.com/language/uzbek",
  "https://www.teleadda.com/language/uzbek/news",
  "https://www.teleadda.com/language/uzbek/sports",
  "https://www.teleadda.com/language/uzbek/technology",
  "https://www.teleadda.com/language/uzbek/business"
];
const SEARCHES = [
  'site:t.me/s/ o‘zbek yangiliklar',
  'site:t.me/s/ O‘zbekiston sport futbol',
  'site:t.me/s/ kino serial musiqa',
  'site:t.me/s/ talabalar universitet',
  'site:t.me/s/ texnologiya IT dasturlash',
  'site:t.me/s/ biznes savdo tadbirkorlik',
  'site:t.me/s/ Toshkent Samarqand Buxoro guruh',
  'site:t.me/s/ hazil kulgu memlar',
  'site:t.me/s/ sayohat kitob adabiyot',
  'site:t.me/s/ ish vakansiya oziq ovqat'
];

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const clean = (s: string) => s.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/&nbsp;/gi," ").replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;/g,"'").replace(/\s+/g," ").trim();
function telegramTarget(raw: string) {
  try {
    const u = new URL(raw.startsWith("//") ? "https:" + raw : raw);
    if (!["t.me","www.t.me","telegram.me","www.telegram.me"].includes(u.hostname.toLowerCase())) return null;
    const p = u.pathname.split("/").filter(Boolean);
    if (p[0] === "s") p.shift();
    if (!p.length || ["joinchat","c","addstickers","proxy","socks"].includes(p[0])) return null;
    const username = p[0].replace(/^@/,"");
    if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) return null;
    return {url:"https://t.me/"+username,username};
  } catch { return null; }
}
async function fetchText(url:string, ms=10000) {
  const c = new AbortController(); const timer = setTimeout(()=>c.abort(),ms);
  try { const r = await fetch(url,{signal:c.signal,headers:{"user-agent":"Mozilla/5.0 (compatible; BilimdonGrowthAI/1.0)","accept":"text/html,application/json"}}); if(!r.ok)return ""; return await r.text(); }
  finally { clearTimeout(timer); }
}
function topicOf(text:string) {
  const t=text.toLocaleLowerCase("uz");
  const groups:[string,string[]][]=[
    ["fan va ilm-fan",["kimyo","kimyogar","fizika","biolog","science","laborator","ilm-fan"]],
    ["yangiliklar",["yangilik","xabar","news","siyosat","iqtisod"]],
    ["sport",["sport","futbol","chempion","liga","tennis","boxing"]],
    ["kino va musiqa",["kino","film","serial","musiqa","music","qo‘shiq","qo'shiq"]],
    ["ta’lim va talabalar",["talaba","universitet","maktab","imtihon","grant","ta’lim","ta'lim"]],
    ["texnologiya",["texnolog","texno","it ","dasturlash","kompyuter","sun’iy intellekt","ai "]],
    ["biznes va savdo",["biznes","savdo","bozor","tadbirkor","marketing","shop","do‘kon","dokon"]],
    ["shahar va mahalliy",["toshkent","samarqand","buxoro","andijon","namangan","farg‘ona","mahalla"]],
    ["ko‘ngilochar",["hazil","kulgu","mem","prikol","anekdot"]],
    ["jamiyat va bloglar",["blog","ayollar","yoshlar","oila","hayot","jamiyat"]],
    ["sayohat",["sayohat","turizm","travel","ziyorat"]],
    ["avtomobil",["avto","mashina","avtomobil","car " ]],
    ["ovqat va retsept",["osh","retsept","taom","pazanda","ovqat"]],
    ["ish va vakansiya",["ish ","vakansiya","job","rezyume"]],
    ["kitob va adabiyot",["kitob","adabiyot","she’r","sher","mutolaa"]]
  ];
  return groups.find(([_,words])=>words.some(w=>t.includes(w)))?.[0] ?? "umumiy auditoriya";
}
function scoreUzbek(text:string) {
  const t=text.toLocaleLowerCase("uz");
  const hints=["o‘zbek","o'zbek","uzbek","o‘zbekiston","uzbekiston","uzbekistan","yangilik","kanal","guruh","toshkent","samarqand","buxoro","andijon","talaba","futbol","kino","biznes","hazil"];
  const n=hints.filter(x=>t.includes(x)).length;
  return Math.min(96, 28+n*8);
}
async function discover() {
  const run = await db.from("growth_runs").insert({run_type:"discovery",status:"running",query_summary:"Uzbek-language public Telegram sources across all topics"}).select("id").single();
  if(run.error) throw run.error;
  const seen = new Map<string,{username:string;title:string;description:string;query:string;member_count:number|null;source_type:string}>();
  for (const directory of DIRECTORIES) {
    try {
      const html = await fetchText(directory,6000);
      const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ?? [];
      for (const anchor of anchors) {
        const hrefMatch=anchor.match(/href=["']([^"']+)["']/i);
        if(!hrefMatch) continue;
        const target=telegramTarget(hrefMatch[1]);
        if(!target) continue;
        const label=clean(anchor.replace(/^[\s\S]*?>/,"").replace(/<\/a>$/i,""));
        const pos=html.indexOf(anchor);
        const context=clean(html.slice(Math.max(0,pos-700),Math.min(html.length,pos+1100)));
        const countMatch=context.match(/([0-9][0-9,.]*)\s*([KMB])?\s*(subscribers|members)/i);
        let memberCount:number|null=null;
        if(countMatch) {
          const n=Number(countMatch[1].replace(/[,.]/g,""));
          const unit=(countMatch[2]||"").toUpperCase();
          memberCount=Math.round(n*(unit==="K"?1000:unit==="M"?1000000:unit==="B"?1000000000:1));
        }
        const sourceType=countMatch&&/members/i.test(countMatch[3])?"group":countMatch?"channel":"unknown";
        const title=label && !/^(join|join on telegram|telegram)$/i.test(label) ? label : "";
        const old=seen.get(target.username);
        if(!old || (!old.title&&title)) seen.set(target.username,{...target,title:title||old?.title||"",description:context.slice(0,900),query:directory,member_count:memberCount??old?.member_count??null,source_type:sourceType!=="unknown"?sourceType:(old?.source_type||"unknown")});
      }
      const rawLinks=html.match(/https?:\/\/(?:www\.)?t\.me\/(?:s\/)?[A-Za-z0-9_]{5,32}/gi) ?? [];
      for(const link of rawLinks) {
        const target=telegramTarget(link);
        if(target&&!seen.has(target.username)) seen.set(target.username,{...target,title:"",description:"",query:directory,member_count:null,source_type:"unknown"});
      }
    } catch(e) { console.log("Directory failed",directory,String(e).slice(0,100)); }
  }
  for (const query of SEARCHES) {
    try {
      const html = await fetchText("https://html.duckduckgo.com/html/?q="+encodeURIComponent(query),5000);
      const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ?? [];
      for (const anchor of anchors) {
        const hrefMatch = anchor.match(/href=["']([^"']+)["']/i);
        if (!hrefMatch) continue;
        let href=hrefMatch[1];
        try { const x=new URL(href, "https://duckduckgo.com"); href=x.searchParams.get("uddg")?decodeURIComponent(x.searchParams.get("uddg")!):href; } catch {}
        const target=telegramTarget(href);
        if(target && !seen.has(target.username)) seen.set(target.username,{...target,title:clean(anchor.replace(/^[\s\S]*?>/,"").replace(/<\/a>$/i,"")),description:"",query,member_count:null,source_type:"unknown"});
      }
    } catch(e) { console.log("Search failed",query,String(e).slice(0,100)); }
  }
  let accepted=0;
  const candidates=[...seen.values()].slice(0,150);
  for(let offset=0;offset<candidates.length;offset+=20) {
    const batch=candidates.slice(offset,offset+20);
    const records=await Promise.all(batch.map(async (item,batchIndex)=>{
      let title=item.title,description=item.description||"";
      if(!title || title.length<3) {
        if(offset+batchIndex<20) {
          try {
            const page=await fetchText("https://t.me/s/"+item.username,6000);
            const titleMatch=page.match(/<meta property="og:title" content="([^"]*)"/i);
            const descMatch=page.match(/<meta property="og:description" content="([^"]*)"/i);
            if(titleMatch) title=clean(titleMatch[1])||title;
            if(descMatch) description=clean(descMatch[1])||description;
          } catch {}
        }
        if(!title || title.length<3) title=item.username;
      }
      if(!title || title==="Telegram") title=item.username;
      const combined=title+" "+description+" "+item.query;
      const fit=scoreUzbek(combined);
      const memberMatch=description.match(/([0-9][0-9,.]*)\\s*([KMB])?\\s*(subscribers|members)/i);
      let memberCount:number|null=null;
      if(memberMatch) { const n=Number(memberMatch[1].replace(/[,.]/g,"")); const unit=(memberMatch[2]||"").toUpperCase(); memberCount=Math.round(n*(unit==="K"?1000:unit==="M"?1000000:unit==="B"?1000000000:1)); }
      const sourceType=item.source_type!=="unknown"?item.source_type:(memberMatch && /members/i.test(memberMatch[3])?"group":memberMatch?"channel":"unknown");
      return {
        source_type:sourceType,title:title.slice(0,240),public_url:"https://t.me/"+item.username,
        username:item.username,language:fit>=44?"uz":"unknown",topic:topicOf(title+" "+description),description:description.slice(0,1200),member_count:item.member_count??memberCount,
        audience_fit_score:fit,collaboration_score:Math.min(95,fit*0.65+18),
        discovery_method:"public_telegram_directories_and_search",source_status:fit>=44?"review_needed":"discovered",
        posting_permission:"unknown",last_checked_at:new Date().toISOString(),
        metadata:{discovery_source:item.query,preview_checked:!!description}
      };
    }));
    const {error}=await db.from("growth_sources").upsert(records,{onConflict:"public_url"});
    if(!error) accepted+=records.length; else console.error("Source batch save failed",error.message);
  }
  await db.from("growth_runs").update({status:"completed",found_count:seen.size,accepted_count:accepted,rejected_count:seen.size-accepted,finished_at:new Date().toISOString(),report:{searches:SEARCHES.length,method:"Telegram public directories, category pages and indexed search",limitations:"Not a complete Telegram directory; public indexed sources only."}}).eq("id",run.data.id);
  return {ok:true,searches:SEARCHES.length,found:seen.size,saved:accepted,scope:"all topics",note:"Public indexed sources only; Telegram has no complete public directory."};
}
async function makeAiCopy(source:any, contentType:string, quizBlock:string) {
  if(!CF_ACCOUNT || !CF_TOKEN) return null;
  const system = "Siz BILIMDON GROWTH AI uchun o‘zbek SMM muharririsiz. Faqat o‘zbek lotin yozuvida bitta qisqa jumla yozing. Faqat umumiy taklif va viktorinaga chaqiriq bo‘lsin. Hech qanday statistika, sana, musobaqa, jamoa, mashhur shaxs, fakt yoki tekshirilmagan ma’lumot kiritmang. Hamkorlik mavjud deb da’vo qilmang, admin ruxsatini so‘rang. Spam ohangidan qoching. Faqat tayyor postni qaytaring.";
  const task = contentType==="partnership" ? "Admin uchun shaxsiy hamkorlik taklifi yozing va ruxsat so‘rang."
    : contentType==="quiz_challenge" ? "Auditoriya uchun mini-viktorina postini yozing; savol va variantlarni o‘zgartirmang, javobni oshkor qilmang."
    : "Manba auditoriyasiga mos tabiiy tanishtiruv posti yozing.";
  const prompt = [task,"Manba: "+source.title,"Mavzu: "+(source.topic||"umumiy"),"Tavsif: "+(source.description||"yo‘q"),"Asosiy havola: https://t.me/Bilimdon_Quiz_UZ","Matn 250-450 belgi, 2-4 qisqa gap. Faqat umumiy chaqiriq, hech qanday fakt yoki statistika yo‘q."].join("\n");
  try {
    const r = await fetch("https://api.cloudflare.com/client/v4/accounts/"+CF_ACCOUNT+"/ai/run/@cf/meta/llama-3.1-8b-instruct", {
      method:"POST", headers:{"authorization":"Bearer "+CF_TOKEN,"content-type":"application/json"},
      body:JSON.stringify({messages:[{role:"system",content:system},{role:"user",content:prompt}],max_tokens:700,temperature:0.65}),
      signal:AbortSignal.timeout(25000)
    });
    if(!r.ok) throw new Error("Workers AI HTTP "+r.status);
    const j=await r.json();
    let out=String(j?.result?.response||"").trim();
    if(out.length<20 || out.length>220 || out.split(/\s+/).length>35) throw new Error("AI matni sifat chegarasidan tashqarida");
    if(/\b(NBA|NHL|LeBron|Crosby|Messi|Ronaldo)\b|turnirlar o‘tkazib|musobaqalar o‘yinlari/i.test(out)) throw new Error("AI matnida tekshirilmagan faktlar bor");
    if(!out.includes("t.me/Bilimdon_Quiz_UZ")) out+="\n\n👉 https://t.me/Bilimdon_Quiz_UZ";
    return out.slice(0,1800);
  } catch(e) { console.log("Workers AI drafting fallback",String(e).slice(0,180)); return null; }
}
async function createTrackingLink(sourceId:string) {
  if(!BOT) throw new Error("Telegram bot token is not configured");
  const {data:s,error}=await db.from("growth_sources").select("id,title,username,public_url").eq("id",sourceId).single();
  if(error||!s) throw new Error("Manba topilmadi");
  const label=("Growth "+String(s.username||s.title||"source")).slice(0,32);
  const response=await fetch("https://api.telegram.org/bot"+BOT+"/createChatInviteLink",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({chat_id:CHANNEL_ID,name:label})
  });
  const payload=await response.json().catch(()=>null);
  if(!response.ok||!payload?.ok||!payload?.result?.invite_link) throw new Error("Telegram invite link yaratolmadi: "+String(payload?.description||response.status));
  const invite=payload.result.invite_link;
  const {data:row,error:insertError}=await db.from("growth_attributions").insert({
    source_id:sourceId,invite_link:invite,invite_name:label,metadata:{source_url:s.public_url,channel_id:CHANNEL_ID,tracking_type:"telegram_chat_member_invite"}
  }).select("id,invite_link,invite_name").single();
  if(insertError) throw insertError;
  return {ok:true,attribution_id:row.id,invite_link:row.invite_link,invite_name:row.invite_name,tracking:"channel_join"};
}
async function generateDraftImage(draftId:string) {
  if(!CF_ACCOUNT||!CF_TOKEN) throw new Error("Cloudflare Workers AI credentials are not configured");
  const since=new Date(Date.now()-24*60*60*1000).toISOString();
  const {count:generatedToday}=await db.from("growth_drafts").select("id",{count:"exact",head:true}).not("image_url","is",null).gte("updated_at",since);
  if((generatedToday||0)>=1) throw new Error("Bepul xarajatni nazorat qilish uchun kunlik Growth AI rasm limiti 1 ta");
  const {data:d,error}=await db.from("growth_drafts").select("id,status,image_prompt,image_url,source_id").eq("id",draftId).single();
  if(error||!d) throw new Error("Draft topilmadi");
  if(d.image_url) return {ok:true,image_url:d.image_url,already_generated:true};
  if(!["pending_approval","approved"].includes(d.status)) throw new Error("Faqat tasdiqlash kutilayotgan draft uchun rasm yaratish mumkin");
  const prompt=String(d.image_prompt||"").slice(0,900)+" Photorealistic polished editorial illustration, landscape 4:3 composition. Absolutely no text, letters, numbers, captions, signs, logos, watermarks, signatures or UI. Do not depict misleading brands or real people.";
  const endpoint="https://api.cloudflare.com/client/v4/accounts/"+encodeURIComponent(CF_ACCOUNT)+"/ai/run/@cf/black-forest-labs/flux-1-schnell";
  const response=await fetch(endpoint,{method:"POST",headers:{"authorization":"Bearer "+CF_TOKEN,"content-type":"application/json"},body:JSON.stringify({prompt,steps:4}),signal:AbortSignal.timeout(120000)});
  const payload=await response.json().catch(()=>null);
  if(!response.ok||payload?.success===false) throw new Error("Workers AI image error HTTP "+response.status);
  const image64=payload?.result?.image??payload?.image;
  if(typeof image64!=="string"||image64.length<1000) throw new Error("Rasm javobida base64 topilmadi");
  const binary=Uint8Array.from(atob(image64),c=>c.charCodeAt(0));
  if(binary.length>5*1024*1024) throw new Error("Rasm 5 MB limitdan katta");
  const path="growth-ai/"+draftId+"-"+crypto.randomUUID()+".jpg";
  const storage=createClient(SUPABASE_URL,KEY).storage.from("bilimdon-images");
  const {error:uploadError}=await storage.upload(path,binary,{contentType:"image/jpeg",upsert:false,cacheControl:"31536000"});
  if(uploadError) throw uploadError;
  const {data:publicData}=storage.getPublicUrl(path);
  const imageUrl=publicData.publicUrl;
  const {error:updateError}=await db.from("growth_drafts").update({image_url:imageUrl,updated_at:new Date().toISOString()}).eq("id",draftId);
  if(updateError) throw updateError;
  return {ok:true,image_url:imageUrl,provider:"Cloudflare Workers AI",model:"@cf/black-forest-labs/flux-1-schnell",visual_review_required:true};
}
async function draft(sourceId:string, contentType:string) {
  if(!["promo","quiz_challenge","partnership","announcement"].includes(contentType)) throw new Error("Noto‘g‘ri content_type");
  const {data:s,error}=await db.from("growth_sources").select("*").eq("id",sourceId).single();
  if(error||!s) throw new Error("Manba topilmadi");
  const topic=s.topic||"umumiy auditoriya";
  let quiz:any=null, quizBlock="";
  if(contentType==="quiz_challenge") {
    const {data:recent}=await db.from("growth_drafts").select("metadata").eq("content_type","quiz_challenge").order("created_at",{ascending:false}).limit(30);
    const used=new Set((recent||[]).map((r:any)=>r.metadata && r.metadata.quiz_question_id).filter(Boolean));
    const {data:questions,error:qError}=await quizDb.from("questions").select("id,category,question_text,options,correct_option_index").eq("is_active",true).limit(150);
    if(qError) throw qError;
    const categoryMap:Record<string,string[]> = {
      "sport":["Sport"],
      "fan va ilm-fan":["Fan va texnika"],
      "texnologiya":["Fan va texnika"],
      "ta’lim va talabalar":["Umumiy bilimlar","Tarix","Geografiya"],
      "kino va musiqa":["Adabiyot","Umumiy bilimlar"],
      "kitob va adabiyot":["Adabiyot"],
      "yangiliklar":["Umumiy bilimlar","Geografiya","Tarix"],
      "biznes va savdo":["Umumiy bilimlar","Mantiqiy savollar"],
      "avtomobil":["Fan va texnika"],
      "umumiy auditoriya":["Umumiy bilimlar","Mantiqiy savollar"]
    };
    const allowed=categoryMap[topic]||[];
    let pool=(questions||[]).filter((q:any)=>!used.has(q.id)&&Array.isArray(q.options)&&q.options.length>=2&&(!allowed.length||allowed.includes(q.category)));
    if(!pool.length) pool=(questions||[]).filter((q:any)=>!used.has(q.id)&&Array.isArray(q.options)&&q.options.length>=2);
    if(pool.length) {
      quiz=pool[Math.floor(Math.random()*pool.length)];
      quizBlock="🧠 Savol: "+quiz.question_text+"\n"+quiz.options.map((o:string,i:number)=>String.fromCharCode(65+i)+") "+o).join("\n")+"\n\nJavobingizni izohlarda yozing!";
    }
  }
  const topicPromo:Record<string,string> = {
    "sport":"⚽ Sport va futbolga oid savollarni yoqtirasizmi? Bilimingizni Bilimdon Quiz’da sinab ko‘ring!",
    "kino va musiqa":"🎬 Kino, musiqa va madaniyatga oid bilimlaringizni qiziqarli savollar bilan sinab ko‘ring!",
    "ta’lim va talabalar":"🎓 O‘rganishni va bilimingizni tekshirishni yoqtirasizmi? Bilimdon Quiz’ga qo‘shiling!",
    "texnologiya":"💡 Texnologiya va ilm-fanga qiziqasizmi? Bilimdon Quiz’da bilimingizni sinab ko‘ring!",
    "fan va ilm-fan":"🔬 Fan va qiziqarli faktlarga qiziqasizmi? Bilimdon Quiz’da o‘zingizni sinab ko‘ring!",
    "yangiliklar":"🧠 Yangiliklardan tashqari bilimingizni ham sinab ko‘ring — Bilimdon Quiz’ga qo‘shiling!",
    "biznes va savdo":"💼 Kundalik bilim va mantiqiy savollarni yoqtirasizmi? Bilimdon Quiz’da qatnashing!",
    "avtomobil":"🚘 Avtomobil va umumiy bilimga oid savollar bilan fikringizni charxlang!",
    "ko‘ngilochar":"😄 Qiziqarli savollar va mini-viktorinalarda qatnashib ko‘ring!",
    "umumiy auditoriya":"🎯 Bilimingizni qiziqarli savollar orqali sinab ko‘ring!"
  };
  const fallback=contentType==="quiz_challenge" && quiz
    ? quizBlock+"\n\n👉 Yana shunday savollar: https://t.me/Bilimdon_Quiz_UZ"
    : contentType==="partnership"
    ? "Assalomu alaykum! "+s.title+" auditoriyasi uchun Bilimdon Quiz bilan kichik hamkorlik taklifimiz bor. Obunachilaringizga mos maxsus savol yoki mini-viktorina tayyorlashimiz mumkin. Bunday taklifni ko‘rib chiqishga tayyormisiz?\nhttps://t.me/Bilimdon_Quiz_UZ"
    : String(topicPromo[topic]||topicPromo["umumiy auditoriya"])+"\n\n👉 https://t.me/Bilimdon_Quiz_UZ";
  const aiText=contentType==="quiz_challenge"?null:await makeAiCopy(s,contentType,"");
  const message=aiText||fallback;
  const {data,error:insertError}=await db.from("growth_drafts").insert({
    source_id:sourceId,content_type:contentType,message_text:message,
    image_prompt:quiz && quiz.category==="Sport" ? "A cinematic football stadium at dusk with a single football on a pristine green pitch, subtle stadium lights, realistic editorial sports photography, energetic but uncluttered." : quiz && quiz.category==="Adabiyot" ? "An elegant open Uzbek literature book on a wooden desk, warm reading light, subtle Central Asian decorative details, refined editorial photography." : "A clean modern editorial illustration related to "+topic+" and general knowledge, attractive and uncluttered.",
    rationale:aiText?"Cloudflare Workers AI matnni auditoriyaga moslashtirdi; nashrdan oldin inson tasdig‘i shart.":"AI mavjud bo‘lmagani yoki javob bermagani uchun xavfsiz shablon ishlatildi; inson tasdig‘i shart.",
    metadata:{quiz_question_id:quiz?quiz.id:null,correct_option_index:quiz?quiz.correct_option_index:null,options:quiz?quiz.options:null,category:quiz?quiz.category:null,ai_used:!!aiText,source_topic:topic}
  }).select("id,status,message_text,rationale,metadata").single();
  if(insertError) throw insertError;
  return data;
}
Deno.serve(async(req:Request)=>{
  if(req.method!=="POST") return new Response("Method not allowed",{status:405});
  if(!SECRET || req.headers.get("x-bilimdon-cron-secret")!==SECRET) return new Response("Unauthorized",{status:401});
  try {
    const body=await req.json().catch(()=>({}));
    if(body.action==="health") return Response.json({ok:true,service:"bilimdon-growth-ai",publishing_default:"approval_required"});
    if(body.action==="telegram_webhook_status") {
      if(!BOT) throw new Error("Telegram bot token is not configured");
      const r=await fetch("https://api.telegram.org/bot"+BOT+"/getWebhookInfo");
      const j=await r.json();
      if(!r.ok||!j.ok) throw new Error("getWebhookInfo failed");
      return Response.json({ok:true,webhook_configured:!!j.result.url,allowed_updates:j.result.allowed_updates||[],pending_update_count:j.result.pending_update_count||0});
    }
    if(body.action==="probe") {
      const checks = await Promise.all(DIRECTORIES.map(async u => {
        try { const r=await fetch(u,{headers:{"user-agent":"Mozilla/5.0","accept":"text/html"},signal:AbortSignal.timeout(10000)}); const t=await r.text(); const links=t.match(/https?:\/\/(?:www\.)?t\.me\/(?:s\/)?[A-Za-z0-9_]{5,32}/gi)||[]; return {url:u,status:r.status,bytes:t.length,telegramLinks:links.length,samples:links.slice(0,8).map(v=>({v,target:telegramTarget(v)})),preview:t.slice(0,120).replace(/\s+/g," ")}; }
        catch(e) { return {url:u,error:String(e).slice(0,200)}; }
      }));
      return Response.json({ok:true,checks});
    }

    if(body.action==="discover") return Response.json(await discover());
    if(body.action==="draft") return Response.json(await draft(String(body.source_id||""),String(body.content_type||"promo")));
    if(body.action==="generate_image") return Response.json(await generateDraftImage(String(body.draft_id||"")));
    if(body.action==="create_tracking_link") return Response.json(await createTrackingLink(String(body.source_id||"")));
    if(body.action==="list_sources") {
      const {data,error}=await db.from("growth_sources").select("id,title,public_url,topic,audience_fit_score,collaboration_score,source_status,posting_permission,member_count").order("collaboration_score",{ascending:false}).limit(Math.min(100,Math.max(1,Number(body.limit)||30)));
      if(error) throw error; return Response.json({ok:true,sources:data});
    }
    if(body.action==="review") {
      const status=body.decision==="approve"?"approved":body.decision==="reject"?"rejected":null;
      if(!status||!body.draft_id) throw new Error("draft_id va approve/reject qarori kerak");
      const {data,error}=await db.from("growth_drafts").update({status,approved_at:status==="approved"?new Date().toISOString():null,approved_by:"owner"}).eq("id",body.draft_id).eq("status","pending_approval").select("id,status").single();
      if(error) throw error; return Response.json({ok:true,draft:data});
    }
    if(body.action==="authorize_source") {
      if(!body.source_id) throw new Error("source_id kerak");
      const {data,error}=await db.from("growth_sources").update({source_status:"authorized",posting_permission:"authorized",updated_at:new Date().toISOString()}).eq("id",body.source_id).select("id,public_url").single();
      if(error) throw error; return Response.json({ok:true,source:data});
    }
    if(body.action==="publish") {
      const id=String(body.draft_id||"");
      const {data:d,error}=await db.from("growth_drafts").select("*,growth_sources(*)").eq("id",id).single();
      if(error||!d) throw new Error("Draft topilmadi");
      const s=d.growth_sources;
      if(d.status!=="approved"||!s||s.source_status!=="authorized"||s.posting_permission!=="authorized") throw new Error("Nashr taqiqlangan: draft tasdiqlangan va manba posting ruxsati authorized bo‘lishi shart");
      if(!BOT||!s.username) throw new Error("Telegram bot token yoki public username mavjud emas");
      const {data:tracking}=await db.from("growth_attributions").select("invite_link").eq("source_id",s.id).limit(1).maybeSingle();
      const buttonUrl=tracking?.invite_link || "https://t.me/Bilimdon_Quiz_UZ";
      const replyMarkup={inline_keyboard:[[{text:"📢 Kanalga o‘tish",url:buttonUrl}]]};

      if(d.content_type==="quiz_challenge") {
        const quizId=String(d.metadata?.quiz_question_id||"");
        const options=Array.isArray(d.metadata?.options)?d.metadata.options:[];
        const correctIndex=Number(d.metadata?.correct_option_index);
        if(!quizId || options.length<2 || options.length>12 || !Number.isInteger(correctIndex) || correctIndex<0 || correctIndex>=options.length) {
          throw new Error("Quiz Poll uchun savol metama’lumotlari to‘liq emas");
        }
        const {data:q,error:qError}=await quizDb.from("questions").select("question_text").eq("id",quizId).single();
        if(qError||!q?.question_text) throw new Error("Quiz savoli bazadan topilmadi");
        const question=String(q.question_text).trim();
        if(question.length<1 || question.length>300) throw new Error("Telegram Quiz Poll savoli 1–300 belgidan iborat bo‘lishi kerak");
        const pollOptions=options.map((value:string,index:number)=>({text:String.fromCharCode(65+index)+") "+String(value)}));
        if(pollOptions.some((o:any)=>o.text.length>100 || o.text.length<2)) throw new Error("Quiz Poll javob varianti 1–100 belgi oralig‘ida bo‘lishi kerak");
        const payload:any={
          chat_id:"@"+s.username,
          question,
          options:pollOptions,
          type:"quiz",
          is_anonymous:true,
          correct_option_id:correctIndex,
          description:"🎯 Bilimingizni sinab ko‘ring!\n\n📚 Manba: Bilimdon Quiz",
          reply_markup:replyMarkup
        };
        if(d.image_url) payload.media={type:"photo",media:d.image_url};
        const r=await fetch("https://api.telegram.org/bot"+BOT+"/sendPoll",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
        const result=await r.json();
        if(!r.ok||!result.ok) {
          await db.from("growth_drafts").update({status:"failed",publication_result:result}).eq("id",id);
          throw new Error("Telegram Quiz Poll yuborishni rad etdi: "+String(result.description||r.status));
        }
        await db.from("growth_drafts").update({status:"published",published_at:new Date().toISOString(),telegram_message_id:result.result.message_id,publication_result:{ok:true,chat_id:result.result.chat?.id,poll_id:result.result.poll?.id,poll_type:result.result.poll?.type,has_media:!!result.result.media_group_id||!!d.image_url,method:"sendPoll"}}).eq("id",id);
        await db.from("growth_publications").insert({source_id:s.id,draft_id:id,target_url:s.public_url,telegram_message_id:result.result.message_id,status:"sent",sent_at:new Date().toISOString()});
        return Response.json({ok:true,message_id:result.result.message_id,method:"sendPoll",poll_type:result.result.poll?.type,has_image:!!d.image_url,has_channel_button:true});
      }

      const cleanMessage=String(d.message_text||"").split("\n").filter((line:string)=>!line.includes("t.me/")).join("\n").trim();
      const hasImage=!!d.image_url;
      const method=hasImage?"sendPhoto":"sendMessage";
      const payload=hasImage
        ? {chat_id:"@"+s.username,photo:d.image_url,caption:cleanMessage,reply_markup:replyMarkup}
        : {chat_id:"@"+s.username,text:cleanMessage,reply_markup:replyMarkup,disable_web_page_preview:true};
      const r=await fetch("https://api.telegram.org/bot"+BOT+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
      const result=await r.json();
      if(!r.ok||!result.ok) {
        await db.from("growth_drafts").update({status:"failed",publication_result:result}).eq("id",id);
        throw new Error("Telegram yuborish rad etdi: "+String(result.description||r.status));
      }
      await db.from("growth_drafts").update({status:"published",published_at:new Date().toISOString(),telegram_message_id:result.result.message_id,publication_result:{ok:true,chat_id:result.result.chat?.id,method}}).eq("id",id);
      await db.from("growth_publications").insert({source_id:s.id,draft_id:id,target_url:s.public_url,telegram_message_id:result.result.message_id,status:"sent",sent_at:new Date().toISOString()});
      return Response.json({ok:true,message_id:result.result.message_id,method});
    }
    return Response.json({ok:false,error:"Unknown action"},{status:400});
  } catch(e) {
    console.error("Growth AI error",e);
    return Response.json({ok:false,error:String(e).slice(0,500)},{status:400});
  }
});
