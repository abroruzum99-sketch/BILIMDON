import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const ADMIN_KEY = KEYS.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const CHANNEL_ID = Deno.env.get("CHANNEL_ID") ?? "@Bilimdon_Quiz_UZ";
const db = createClient(SUPABASE_URL, ADMIN_KEY).schema("bilimdon");
const growthDb = createClient(SUPABASE_URL, ADMIN_KEY);

async function tg(method: string, payload: Record<string, unknown>) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(`Telegram ${method}: ${JSON.stringify(json)}`);
  return json.result;
}
async function ensurePlayer(u: any, referralSource?: string) {
  const { data, error } = await db.from("players").upsert({
    telegram_user_id: u.id, username: u.username ?? null,
    first_name: u.first_name ?? "Ishtirokchi", last_active_at: new Date().toISOString()
  }, { onConflict: "telegram_user_id" }).select("id").single();
  if (error) throw error;
  if (referralSource && /^[a-z0-9_-]{1,32}$/i.test(referralSource)) {
    const { error: sourceError } = await db.from("players")
      .update({ referral_source: referralSource })
      .eq("id", data.id).is("referral_source", null);
    if (sourceError) throw sourceError;
  }
  return data.id;
}
function categoryEmoji(category:string) {
  const c=String(category??"").toLowerCase();
  if(c.includes("tarix")) return "🏛️";
  if(c.includes("geograf")) return "🌍";
  if(c.includes("adabiyot")) return "📚";
  if(c.includes("sport")) return "⚽";
  if(c.includes("fan") || c.includes("texnika")) return "🔬";
  if(c.includes("mantiq")) return "🧩";
  return "🧠";
}
function formattedQuestion(q:any) {
  return `${categoryEmoji(q.category)} ${String(q.question_text??"").trim()}`.slice(0,300);
}
function chooseQuizQuestions(bank:any[],count=15) {
  const pool=[...bank];
  const shuffle=(a:any[])=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
  const illustrated=shuffle(pool.filter((q:any)=>!!q.image_url)).slice(0,Math.min(2,count));
  const used=new Set(illustrated.map((q:any)=>q.id));
  const rest=shuffle(pool.filter((q:any)=>!used.has(q.id))).slice(0,count-illustrated.length);
  return shuffle([...illustrated,...rest]);
}
async function quiz(chatId: number, user: any) {
  const playerId = await ensurePlayer(user);
  const { data: old } = await db.from("quiz_sessions").select("id").eq("player_id", playerId).eq("status", "active");
  if (old?.length) await db.from("quiz_sessions").update({ status: "abandoned", finished_at: new Date().toISOString() }).in("id", old.map((x: any) => x.id));
  const { data: bank, error } = await db.rpc("pick_fresh_questions",{p_count:15,p_image_limit:2});
  if (error) throw error;
  if (!bank || bank.length !== 15) return tg("sendMessage", { chat_id: chatId, text: "Viktorina uchun 15 ta savol to‘liq tayyor emas. Hech qanday qisqa viktorina yuborilmadi. Keyinroq urinib ko‘ring." });
  const selected = bank;
  const { data: s, error: se } = await db.from("quiz_sessions").insert({ player_id: playerId, quiz_type:"private", status:"active", total_questions:selected.length, score:0 }).select("id").single();
  if (se) throw se;
  await tg("sendMessage", { chat_id:chatId, text:`🧠 Bilimdon Quiz boshlandi! ${selected.length} ta yangi savol. Har bir to‘g‘ri javob — 1 ball.` });
  for (let i=0;i<selected.length;i++) {
    const q=selected[i];
    if (q.image_url) await tg("sendPhoto",{chat_id:chatId,photo:q.image_url,caption:`🖼 ${q.category} • ${i+1}/${selected.length}${q.image_credit ? "\nRasm: "+q.image_credit : ""}`});
    const poll=await tg("sendPoll",{
      chat_id:chatId,question:formattedQuestion(q),options:q.options,type:"quiz",
      is_anonymous:false,correct_option_id:q.correct_option_index,
      explanation:String(q.explanation??"").slice(0,200)||undefined,allows_revoting:false
    });
    const pollId=poll?.poll?.id;
    if(!pollId) throw new Error("Telegram sendPoll javobida poll.id topilmadi");
    const {error:le}=await db.from("session_questions").insert({session_id:s.id,question_id:q.id,position:i+1,telegram_poll_id:String(pollId)});
    if(le) throw le;
  }
}
function tashkentDate(date:Date) {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tashkent",year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
}
function periodBounds(weekly:boolean) {
  const [year,month,day]=tashkentDate(new Date()).split("-").map(Number);
  const localCalendarDay=new Date(Date.UTC(year,month-1,day));
  if(weekly) localCalendarDay.setUTCDate(localCalendarDay.getUTCDate()-((localCalendarDay.getUTCDay()+6)%7));
  const startUtc=localCalendarDay.getTime()-5*60*60*1000;
  const endUtc=startUtc+(weekly?7:1)*24*60*60*1000;
  return {from:new Date(startUtc).toISOString(),to:new Date(endUtc).toISOString()};
}
async function getLeaderboard(weekly:boolean) {
  const {from,to}=periodBounds(weekly);
  const {data:sessions,error}=await db.from("quiz_sessions").select("player_id,score").eq("status","completed").gte("started_at",from).lt("started_at",to);
  if(error) throw error;
  const sums=new Map<string,number>();
  for(const s of sessions??[]) sums.set(s.player_id,(sums.get(s.player_id)??0)+s.score);
  const ids=[...sums.keys()];
  if(!ids.length) return [];
  const {data:players,error:pe}=await db.from("players").select("id,first_name,username").in("id",ids);
  if(pe) throw pe;
  const names=new Map((players??[]).map((p:any)=>[p.id,p.username?`@${p.username}`:p.first_name]));
  return ids.map(id=>({id,score:sums.get(id)??0,name:names.get(id)??"Ishtirokchi"}))
    .sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name));
}
async function leaderboard(chatId:number, weekly:boolean) {
  const rows=await getLeaderboard(weekly);
  const keyboard={inline_keyboard:[[{text:"🚀 Rasmiy reytingga kirish",url:"https://t.me/AqilvoyBilimdonQuizUzBot"}]]};
  if(!rows.length) return tg("sendMessage",{chat_id:chatId,
    text:weekly
      ?"🏆 HAFTALIK TOP-10\n\nHozircha haftalik natijalar yo‘q. Birinchi bo‘lib reytingni boshlang!\n\n🤖 Rasmiy TOP-10 ga kirish uchun botda shaxsiy viktorinada qatnashing."
      :"📊 BUGUNGI TOP-10\n\nHozircha bugungi natijalar yo‘q. Birinchi bo‘lib ball to‘plang!\n\n🤖 Rasmiy TOP-10 ga kirish uchun botda shaxsiy viktorinada qatnashing.",
    reply_markup:keyboard
  });
  await tg("sendMessage",{chat_id:chatId,
    text:`${weekly?"🏆 HAFTALIK TOP-10":"📊 BUGUNGI TOP-10"}\n\n${rows.slice(0,10).map((r,i)=>`${i+1}. ${r.name} — ${r.score} ball`).join("\n")}\n\n🚀 Siz ham reytingda qatnashing!`,
    reply_markup:keyboard
  });
}
function nextMatchText() {
  const now=new Date();
  const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Tashkent",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
  const h=Number(parts.find(x=>x.type==="hour")?.value??0);
  const m=Number(parts.find(x=>x.type==="minute")?.value??0);
  const minutes=h*60+m;
  if(minutes<12*60) return "bugun soat 12:00 da";
  if(minutes<20*60) return "bugun soat 20:00 da";
  return "ertaga soat 12:00 da";
}
async function sendWelcome(chatId:number) {
  return tg("sendMessage",{chat_id:chatId,
    text:"🧠 BILIMDON QUIZ\n\nHozircha barcha savol-javoblar faqat rasmiy kanalimizda o‘tkaziladi. Savolga shu kanalning o‘zida javob bering va muhokamada qatnashing.\n\n🤖 Botdagi 15 savollik musobaqa va TOP-10 reyting 3 000 dan ortiq obunachiga yetganimizdan keyingi bosqichda ishga tushadi.\n\n👇 Kanalimizga qo‘shiling:",
    reply_markup:{inline_keyboard:[
      [{text:"📢 BILIMDON QUIZ KANALI",url:"https://t.me/Bilimdon_Quiz_UZ"}]
    ]}
  });
}

async function channelVote(c:any) {
  const match=String(c.data??"").match(/^cq:([0-9a-f-]{36}):([0-3])$/i);
  if(!match || !c.from?.id) return;
  const postId=match[1], choice=Number(match[2]);
  const {data:post,error:pe}=await db.from("channel_quiz_posts").select("id,question_id,status,created_at").eq("id",postId).maybeSingle();
  if(pe) throw pe;
  if(!post || post.status!=="active") return tg("answerCallbackQuery",{callback_query_id:c.id,text:"Bu savol hozircha faol emas.",show_alert:true});
  // No age limit: old channel questions and their answer buttons stay usable indefinitely.
  const {data:old,error:oe}=await db.from("channel_quiz_votes").select("id").eq("post_id",postId).eq("telegram_user_id",c.from.id).maybeSingle();
  if(oe) throw oe;
  if(old) return tg("answerCallbackQuery",{callback_query_id:c.id,text:"Siz bu savolga allaqachon javob bergansiz.",show_alert:true});
  const {data:q,error:qe}=await db.from("questions").select("correct_option_index,options,explanation").eq("id",post.question_id).single();
  if(qe) throw qe;
  const {error:ie}=await db.from("channel_quiz_votes").insert({post_id:postId,telegram_user_id:c.from.id,selected_option_index:choice,is_correct:choice===q.correct_option_index});
  if(ie) {
    if(ie.code==="23505") return tg("answerCallbackQuery",{callback_query_id:c.id,text:"Javobingiz qabul qilingan."});
    throw ie;
  }
  const correctText=String(q.options?.[q.correct_option_index]??"");
  const explanation=String(q.explanation??"").trim();
  const feedback=choice===q.correct_option_index
    ? "✅ To‘g‘ri javob! Barakalla."
    : `❌ Noto‘g‘ri. To‘g‘ri javob: ${correctText}. ${explanation}`;
  return tg("answerCallbackQuery",{callback_query_id:c.id,text:feedback.slice(0,190),show_alert:choice!==q.correct_option_index});
}
async function callback(c:any) {
  if(!c?.from) return;
  if(String(c.data??"").startsWith("cq:")) return channelVote(c);
  if(!c?.message?.chat?.id) return;
  const chatId=c.message.chat.id;
  await tg("answerCallbackQuery",{callback_query_id:c.id});
  if(c.data==="start_quiz"||c.data==="daily"||c.data==="weekly") return tg("sendMessage",{chat_id:chatId,text:"Hozircha botdagi musobaqa va TOP-10 vaqtincha ishga tushirilmagan. Barcha savol-javoblar Bilimdon Quiz kanalida davom etadi."});
}
async function adminStats(chatId:number) {
  const {data:adminRow,error:adminError}=await db.from("agent_state").select("value").eq("key","admin_chat_id").maybeSingle();
  if(adminError) throw adminError;
  const adminId=typeof adminRow?.value==="string"?adminRow.value:String(adminRow?.value??"");
  if(!adminId || String(chatId)!==adminId) return tg("sendMessage",{chat_id:chatId,text:"Bu buyruq faqat administrator uchun."});
  const weekAgo=new Date(Date.now()-7*24*60*60*1000).toISOString();
  const [{count:activeQuestions,error:qe},{count:players,error:pe},{count:activePlayers,error:ae},{count:channelReferrals,error:re},{data:sessions,error:se},{data:latest,error:ge},{data:deliveries,error:de},{data:backup,error:be}] = await Promise.all([
    db.from("questions").select("id",{count:"exact",head:true}).eq("is_active",true),
    db.from("players").select("id",{count:"exact",head:true}),
    db.from("players").select("id",{count:"exact",head:true}).gte("last_active_at",weekAgo),
    db.from("players").select("id",{count:"exact",head:true}).eq("referral_source","kanal"),
    db.from("quiz_sessions").select("score,total_questions").eq("status","completed").gte("finished_at",weekAgo),
    db.from("question_generation_runs").select("status,generated_count,rejected_count,created_at").order("created_at",{ascending:false}).limit(1),
    db.from("channel_delivery_logs").select("action,status,created_at").order("created_at",{ascending:false}).limit(10),
    db.from("agent_state").select("value").eq("key","backup_last_success").maybeSingle()
  ]);
  for(const e of [qe,pe,ae,re,se,ge,de,be]) if(e) throw e;
  const n=sessions?.length??0;
  const avg=n?Math.round(sessions.reduce((sum:number,s:any)=>sum+Number(s.score??0),0)/n*10)/10:0;
  const pct=n?Math.round(sessions.reduce((sum:number,s:any)=>sum+(Number(s.total_questions)>0?Number(s.score??0)/Number(s.total_questions)*100:0),0)/n):0;
  const gen=latest?.[0];
  const backupInfo=backup?.value;
  const deliveryText=(deliveries??[]).length?(deliveries??[]).slice(0,5).map((d:any)=>"• "+d.action+": "+d.status).join("\n"):"Hozircha qayd yo‘q";
  const text="📊 BILIMDON QUIZ — ADMIN STATISTIKA\n\n"+
    "Faol savollar: "+(activeQuestions??0)+"\n"+
    "Ro‘yxatdan o‘tganlar: "+(players??0)+"\n"+
    "Kanal orqali kelganlar: "+(channelReferrals??0)+"\n"+
    "7 kun ichida faol: "+(activePlayers??0)+"\n"+
    "Yakunlangan viktorinalar (7 kun): "+n+"\n"+
    "O‘rtacha natija: "+avg+" ball ("+pct+"%)\n"+
    "Oxirgi AI: "+(gen?gen.status+"; qabul "+gen.generated_count+"; rad "+gen.rejected_count:"qayd yo‘q")+"\n"+
    "Zaxira nusxasi: "+(backupInfo?.created_at??"hali yo‘q")+"\n\n"+
    "Kanal yetkazilishi:\n"+deliveryText;
  return tg("sendMessage",{chat_id:chatId,text});
}

async function trackGrowthJoin(update:any) {
  const chat=update?.chat;
  const expected=CHANNEL_ID.startsWith("@")?CHANNEL_ID.slice(1).toLowerCase():CHANNEL_ID;
  if(String(chat?.id)!==String(CHANNEL_ID) && String(chat?.username||"").toLowerCase()!==expected) return;
  const oldStatus=String(update?.old_chat_member?.status||"left");
  const newStatus=String(update?.new_chat_member?.status||"");
  const active=["member","administrator","creator"];
  if(active.includes(oldStatus)||!active.includes(newStatus)) return;
  const invite=update?.invite_link?.invite_link;
  const userId=update?.new_chat_member?.user?.id;
  if(!invite||!userId) return;
  const {data:attribution,error}=await growthDb.from("growth_attributions").select("id").eq("invite_link",invite).maybeSingle();
  if(error) throw error;
  if(!attribution) return;
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(String(userId)));
  const userHash=Array.from(new Uint8Array(digest)).map((b:number)=>b.toString(16).padStart(2,"0")).join("");
  const {error:insertError}=await growthDb.from("growth_referrals").insert({attribution_id:attribution.id,user_hash:userHash,event_type:"channel_join"});
  if(insertError) { if(insertError.code==="23505") return; throw insertError; }
  const {error:countError}=await growthDb.rpc("increment_growth_attribution",{p_attribution_id:attribution.id});
  if(countError) throw countError;
}
async function message(m:any) {
  if(m.chat?.type!=="private"||!m.from) return;
  const c=m.text?.trim().split(/\s+/)[0].split("@")[0].toLowerCase();
  if(c==="/stats") return adminStats(m.chat.id);
  if(c==="/id") return tg("sendMessage",{chat_id:m.chat.id,text:`Telegram chat ID: ${m.chat.id}\n\nBu raqamni faqat administrator sozlamasini ulash uchun foydalaning.`});
  if(c==="/start"||c==="/help") return sendWelcome(m.chat.id);
  if(c==="/quiz"||c==="/daily"||c==="/weekly") return tg("sendMessage",{chat_id:m.chat.id,text:"Hozircha botdagi musobaqa va TOP-10 vaqtincha ishga tushirilmagan. Barcha savol-javoblar Bilimdon Quiz kanalida davom etadi: https://t.me/Bilimdon_Quiz_UZ"});
  if(m.text) return tg("sendMessage",{chat_id:m.chat.id,text:"Viktorinani boshlash uchun 🚀 BOSHLASH tugmasini bosing yoki /quiz yuboring."});
}
async function pollAnswer(a:any) {
  if(!a?.user?.id||!a.poll_id||!Array.isArray(a.option_ids)||a.option_ids.length!==1) return;
  let link:any=null;
  for(let attempt=0;attempt<4;attempt++){
    const {data,error}=await db.from("session_questions").select("id,session_id,question_id").eq("telegram_poll_id",a.poll_id).maybeSingle();
    if(error) throw error;
    if(data){link=data;break;}
    if(attempt<3) await new Promise(resolve=>setTimeout(resolve,250));
  }
  if(!link) { console.warn("Poll answer received without session mapping",a.poll_id); return; }
  const {data:p,error:playerError}=await db.from("players").select("id").eq("telegram_user_id",a.user.id).maybeSingle();
  if(playerError) throw playerError;
  if(!p) return;
  const {data:session,error:sessionError}=await db.from("quiz_sessions").select("id").eq("id",link.session_id).eq("player_id",p.id).eq("status","active").maybeSingle();
  if(sessionError) throw sessionError;
  if(!session) return;
  const {data:exists,error:existsError}=await db.from("answers").select("id").eq("session_question_id",link.id).maybeSingle();
  if(existsError) throw existsError;
  if(exists) return;
  const {data:q,error:qe}=await db.from("questions").select("correct_option_index").eq("id",link.question_id).single();
  if(qe) throw qe;
  const correct=a.option_ids[0]===q.correct_option_index;
  const {error:ae}=await db.from("answers").insert({session_question_id:link.id,player_id:p.id,selected_option_index:a.option_ids[0],is_correct:correct});
  if(ae) { if(ae.code==="23505") return; throw ae; }
  const {data:scoreRows,error:scoreError}=await db.rpc("recalculate_session_score",{p_session_id:link.session_id});
  if(scoreError) throw scoreError;
  const state=Array.isArray(scoreRows)?scoreRows[0]:scoreRows;
  if(!state) throw new Error("Viktorina natijasini hisoblab bo‘lmadi");
  if(state.done) {
    const daily=await getLeaderboard(false);
    const weekly=await getLeaderboard(true);
    const dailyRank=daily.findIndex((x:any)=>x.id===p.id)+1;
    const weeklyRank=weekly.findIndex((x:any)=>x.id===p.id)+1;
    const rankText=(n:number)=>n>0?`${n}-o‘rin`:"hali reytingda yo‘q";
    await tg("sendMessage",{chat_id:a.user.id,text:`🎉 VIKTORINA YAKUNLANDI!\n\n⭐ Sizning natijangiz: ${state.score}/${state.total_questions} ball\n📊 Bugungi reyting: ${rankText(dailyRank)}\n🏆 Haftalik reyting: ${rankText(weeklyRank)}\n\n⏰ Keyingi bellashuv ${nextMatchText()}.\n\nBilimingizni sinashda davom eting! 🚀`});
  }
}

async function trackChannelDelivery<T>(action:string, expected:number|null, run:()=>Promise<T>):Promise<T> {
  const started = new Date().toISOString();
  try {
    const result:any = await run();
    const delivered = typeof result === "number" ? result : (result?.published === true ? 1 : 1);
    const {error} = await db.from("channel_delivery_logs").insert({
      action,status:"success",delivered_count:delivered,expected_count:expected,
      details:{started_at:started,finished_at:new Date().toISOString()}
    });
    if(error) console.error("Could not save channel delivery success",error);
    return result;
  } catch(error) {
    const deliveredCount = Number((error as any)?.delivered_count ?? 0);
    const rollback = (error as any)?.rollback ?? null;
    const {error:logError} = await db.from("channel_delivery_logs").insert({
      action,status:"failed",delivered_count:deliveredCount,expected_count:expected,
      details:{started_at:started,error:String(error).slice(0,1000),rollback}
    });
    if(logError) console.error("Could not save channel delivery failure",logError);
    throw error;
  }
}

async function questionSourceLine(questionId:string) {
  const {data,error}=await db.from("question_sources").select("source_title,source_url").eq("question_id",questionId).maybeSingle();
  if(error) throw error;
  if(!data?.source_url) return "";
  const {data:unverified,error:verificationError}=await db.from("admin_audit_findings").select("id").eq("question_id",questionId).eq("finding_code","source_unverified").eq("status","open").maybeSingle();
  if(verificationError) throw verificationError;
  if(unverified) return "";
  return "\n\n📚 Manba: "+String(data.source_title??"Manba")+" — "+String(data.source_url);
}

type SentChannelPost = { question_id:string; message_id:number };

async function sendSingleChannelQuizPost(q:any, heading:string, onSent?:(post:SentChannelPost)=>void) {
  const options=Array.isArray(q.options)?q.options:[];
  if(options.length!==4) throw new Error("Kanal savolida aynan 4 ta javob varianti bo‘lishi shart");
  const payload:Record<string,unknown>={
    chat_id:CHANNEL_ID,
    question:formattedQuestion(q),
    options:options.map((v:string)=>String(v).slice(0,100)),
    type:"quiz",
    is_anonymous:true,
    correct_option_id:q.correct_option_index,
    explanation:String(q.explanation??"").slice(0,200)||undefined,
    allows_revoting:false,
    description:heading
  };
  if(q.image_url) payload.media={type:"photo",media:q.image_url};
  const poll=await tg("sendPoll",payload);
  if(!poll?.poll?.id||!poll?.message_id) throw new Error("Telegram yagona Quiz Poll posti tasdiqlanmadi");
  onSent?.({question_id:q.id,message_id:Number(poll.message_id)});
  const {error:pe}=await db.from("channel_quiz_posts").insert({
    question_id:q.id,channel_chat_id:String(CHANNEL_ID),message_id:poll.message_id,status:"active"
  });
  if(pe) throw pe;
  return poll;
}

async function publishChannelQuiz() {
  const {data:bank,error}=await db.rpc("pick_fresh_channel_questions",{p_count:15,p_image_limit:1});
  if(error) throw error;
  if(!bank || bank.length!==15) throw new Error("Kanal viktorinasi uchun 15 ta savol to‘liq topilmadi; hech narsa yuborilmadi");

  const sent:SentChannelPost[]=[];
  const attempted=new Set<string>();
  try {
    for(let i=0;i<bank.length;i++){
      const q=bank[i];
      attempted.add(q.id);
      await sendSingleChannelQuizPost(
        q,
        "🧠 BILIMDON | MINI-VIKTORINA • "+(i+1)+"/"+bank.length,
        (post)=>sent.push(post)
      );
      attempted.delete(q.id);
    }
    return sent.length;
  } catch(error) {
    const rollbackFailed:SentChannelPost[]=[];
    let deletedCount=0;
    for(const post of [...sent].reverse()){
      try {
        await tg("deleteMessage",{chat_id:CHANNEL_ID,message_id:post.message_id});
        const {error:closeError}=await db.from("channel_quiz_posts")
          .update({status:"closed"}).eq("message_id",post.message_id).eq("status","active");
        if(closeError) throw closeError;
        deletedCount++;
      } catch(cleanupError) {
        rollbackFailed.push(post);
        console.error("Bilimdon batch rollback failed",post,cleanupError);
      }
    }

    const uncertainIds=[...attempted].filter(id=>!sent.some(post=>post.question_id===id));
    const preserveIds=new Set([
      ...rollbackFailed.map(post=>post.question_id),
      ...uncertainIds
    ]);
    const releaseIds=bank.map((q:any)=>String(q.id)).filter((id:string)=>!preserveIds.has(id));
    let rotationReleaseError:string|null=null;
    if(releaseIds.length){
      const [questionRelease,imageRelease]=await Promise.all([
        db.from("question_rotation").delete().in("question_id",releaseIds),
        db.from("image_rotation").delete().in("question_id",releaseIds)
      ]);
      rotationReleaseError=questionRelease.error?.message??imageRelease.error?.message??null;
    }

    const unresolvedCount=rollbackFailed.length+uncertainIds.length;
    const failure:any=new Error(
      "15 savollik kanal yuborishi to‘liq tugamadi. Yuborilgan postlar bo‘yicha qaytarish: "+
      deletedCount+"/"+sent.length+"; ko‘rinib qolgan yoki yuborilganligi noaniq postlar: "+unresolvedCount+"."
    );
    failure.delivered_count=unresolvedCount;
    failure.rollback={
      attempted_count:sent.length+uncertainIds.length,
      deleted_count:deletedCount,
      rollback_failed_message_ids:rollbackFailed.map(post=>post.message_id),
      uncertain_question_ids:uncertainIds,
      rotation_release_error:rotationReleaseError
    };
    throw failure;
  }
}

async function publishDailyQuestion() {
  const {data:bank,error}=await db.rpc("pick_fresh_channel_questions",{p_count:1,p_image_limit:1});
  if(error) throw error;
  const q=bank?.[0];
  if(!q) throw new Error("Yangi savol topilmadi");
  await sendSingleChannelQuizPost(q,"🌞 BILIMDON | KUN SAVOLI");
  return {published:true,category:q.category};
}

async function publishSinglePostTest() {
  const {data:q,error}=await db.from("questions").select("id,category,question_text,options,correct_option_index,explanation,image_url")
    .eq("id","618613f8-5f1a-4c33-a2af-580aa416c9fd").eq("is_active",true).is("image_url",null).single();
  if(error) throw error;
  const sent=await sendSingleChannelQuizPost(q,"🧠 BILIMDON | RASMSIZ TEST");
  return {published:true,message_id:sent.message_id,category:q.category,has_image:!!q.image_url};
}

async function publishApprovedImageTest() {
  const questionId = "89c82ace-9a28-48c8-a32d-852fe0f417c6";
  const {data:q,error}=await db.from("questions").select("id,category,question_text,options,correct_option_index,explanation")
    .eq("id",questionId).eq("is_active",true).single();
  if(error) throw error;
  const {data:asset,error:assetError}=await db.from("image_assets").select("image_url")
    .eq("linked_question_id",questionId).eq("status","approved").eq("source_type","ai_generated").single();
  if(assetError) throw assetError;
  const sent=await sendSingleChannelQuizPost({...q,image_url:asset.image_url},"🧠 BILIMDON | RASM VA SAVOL TESTI");
  return {published:true,message_id:sent.message_id,category:q.category,has_image:true};
}

async function publishEveningTeaser() {
  const teasers=[
    "🧩 Bir ozdan so‘ng fikrlashni charxlaymiz! Soat 20:00 dagi Bilimdon viktorinasiga tayyormisiz?\n\n📚 15 ta savol • 15 imkoniyat • 1 ta maqsad — bilimni sinash!",
    "🔎 Bugun o‘zingizni qanchalik sinab ko‘rdingiz? Kechki bellashuvda yangi savollar va kutilmagan javoblar kutmoqda.\n\n⏰ Soat 20:00 — Bilimdon Quiz!",
    "⚡ Diqqat, bilimdonlar! Tarix, fan, geografiya va mantiq bo‘yicha 15 ta yangi savol yaqin.\n\nDo‘stlaringizni ham taklif qiling! 🧠\n⏰ 20:00 da shu kanalda."
  ];
  const day=Math.floor(Date.now()/86400000);
  const text=teasers[day%teasers.length];
  await tg("sendMessage",{chat_id:CHANNEL_ID,text});
  return {published:true};
}

Deno.serve(async(req:Request)=>{
  if(req.method==="GET") {
    const u=new URL(req.url);
    if(u.searchParams.get("setup")===WEBHOOK_SECRET && WEBHOOK_SECRET && BOT_TOKEN) {
      try {
        const hook=`${SUPABASE_URL}/functions/v1/bilimdon-quiz`;
        await tg("setWebhook",{url:hook,secret_token:WEBHOOK_SECRET,allowed_updates:["message","poll_answer","callback_query","chat_member"]});
        return Response.json({ok:true,message:"Telegram webhook ulandi"});
      } catch(e) { console.error(e); return Response.json({ok:false,error:String(e)},{status:500}); }
    }
    return new Response("Bilimdon Quiz webhook ready");
  }
  if(req.method!=="POST") return new Response("Method not allowed",{status:405});
  if(!BOT_TOKEN||!WEBHOOK_SECRET||!SUPABASE_URL||!ADMIN_KEY) return Response.json({error:"Function secrets are not configured"},{status:503});
  if(req.headers.get("x-telegram-bot-api-secret-token")!==WEBHOOK_SECRET) return new Response("Unauthorized",{status:401});
  try {
    const u=await req.json();
    if(u.action==="publish") { const count=await trackChannelDelivery("channel_quiz_15",15,publishChannelQuiz); return Response.json({ok:true,published:count}); }
    if(u.action==="morning") { const result=await trackChannelDelivery("morning_question",1,publishDailyQuestion); return Response.json({ok:true,...result}); }
    if(u.action==="test_single_post") { const result=await trackChannelDelivery("single_post_test",1,publishSinglePostTest); return Response.json({ok:true,...result}); }
    if(u.action==="publish_approved_image_test") { const result=await trackChannelDelivery("approved_image_question_test",1,publishApprovedImageTest); return Response.json({ok:true,...result}); }
    if(u.action==="teaser") { const result=await trackChannelDelivery("evening_teaser",1,publishEveningTeaser); return Response.json({ok:true,...result}); }
    if(u.action==="daily") { await trackChannelDelivery("daily_top10",1,()=>leaderboard(CHANNEL_ID,false)); return Response.json({ok:true}); }
    if(u.action==="weekly") { await trackChannelDelivery("weekly_top10",1,()=>leaderboard(CHANNEL_ID,true)); return Response.json({ok:true}); }
    if(u.message) await message(u.message);
    if(u.callback_query) await callback(u.callback_query);
    if(u.poll_answer) await pollAnswer(u.poll_answer);
    if(u.chat_member) await trackGrowthJoin(u.chat_member);
    return Response.json({ok:true});
  }
  catch(e){ console.error("Bilimdon webhook error",e); return Response.json({ok:false}); }
});