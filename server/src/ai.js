const abusive = /\b(fuck|bitch|cunt|nigger|retard)\b/i;

async function askModel(system, user) {
  if (!process.env.OPENROUTER_API_KEY) return null;
  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OPENROUTER_MODEL || "google/gemini-2.0-flash-001",
        temperature: 0.2, max_tokens: 180,
        messages: [{ role: "system", content: system }, { role: "user", content: user }]
      }),
      signal: AbortSignal.timeout(7000)
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch { return null; }
}

export async function moderate(text) {
  if (abusive.test(text)) return false;
  const result = await askModel(
    "You moderate short public cricket fan chat. Reply only ALLOW or BLOCK. Block targeted harassment, hate, threats, sexual abuse and severe profanity. Allow ordinary sports banter.",
    text
  );
  return !result || /^ALLOW\b/i.test(result);
}

export async function makeCommentary(ball) {
  const facts = `Innings ${ball.innings}, over ${ball.over + 1}.${ball.ball}, ${ball.batter} scored ${ball.batterRuns} off this delivery; team runs from delivery ${ball.runs}; ${ball.wicket ? "wicket" : "no wicket"}.`;
  const generated = await askModel(
    "Write one short, lively cricket commentary line. Use only the supplied delivery facts. Do not invent score, player form, match situation or outcome.",
    facts
  );
  return generated || (ball.wicket
    ? `OUT! ${ball.batter} is dismissed. A huge moment in the match!`
    : ball.batterRuns === 4 ? `FOUR! ${ball.batter} finds the boundary.`
    : ball.batterRuns === 6 ? `SIX! ${ball.batter} launches it over the ropes.`
    : `${ball.batter} adds ${ball.runs} run${ball.runs === 1 ? "" : "s"} from the delivery.`);
}

export async function answerFromFacts(question, facts) {
  if (!facts || !facts.trim()) return "I can't answer that from the match data available yet.";
  const q = question.toLowerCase();
  if (/top scorer|most runs|highest run/.test(q)) {
    const lines = facts.split("\n").filter(x => x.startsWith("BATTER:"));
    if (!lines.length) return "I can't answer that from the match data available yet.";
    const top = lines.map(x => { const m = x.match(/^BATTER:(.+):(\d+)$/); return m ? { name:m[1], runs:+m[2] } : null; }).filter(Boolean).sort((a,b)=>b.runs-a.runs)[0];
    return top ? `${top.name} is the top scorer with ${top.runs} runs.` : "I can't answer that from the match data available yet.";
  }
  const result = await askModel(
    "Answer only from the supplied structured match facts. If the facts do not contain the answer, say exactly: I can't answer that from the match data available yet. Never estimate or invent numbers.",
    `MATCH FACTS:\n${facts}\nQUESTION: ${question}`
  );
  return result || "I can currently answer top-scorer questions from the stored match data. I can't answer that from the match data available yet.";
}
