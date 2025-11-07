/* script.js -- client-side to call your Cloudflare Worker proxy */

const chatForm = document.getElementById("chatForm");
const userInput = document.getElementById("userInput");
const chatWindow = document.getElementById("chatWindow");

const WORKER_URL = "https://lorealchatbot.debanhi-sandoval01.workers.dev/"; // <- set your Worker URL here

function appendMessage(role, text) {
  const div = document.createElement("div");
  div.className = role === "user" ? "msg user" : "msg assistant";
  div.textContent = (role === "user" ? "You: " : "Bot: ") + text;
  chatWindow.appendChild(div);
  chatWindow.scrollTop = chatWindow.scrollHeight;
}

chatWindow.innerHTML = ""; // clear initial text
appendMessage("assistant", "👋 Hello! How can I help you today?");

chatForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = userInput.value.trim();
  if (!text) return;
  appendMessage("user", text);
  userInput.value = "";
  appendMessage("assistant", "…thinking…");

  try {
    const body = { messages: [{ role: "user", content: text }] };

    const resp = await fetch(WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    // handle non-JSON or error
    const textResp = await resp.text();
    if (!resp.ok) {
      // replace last "thinking" with error
      const last = chatWindow.querySelector(".msg.assistant:last-of-type");
      if (last && last.textContent.includes("thinking")) last.remove();
      appendMessage("assistant", `Error: ${resp.status} ${textResp}`);
      return;
    }

    // parse OpenAI response JSON (worker forwards OpenAI response)
    let data;
    try {
      data = JSON.parse(textResp);
    } catch (err) {
      const last = chatWindow.querySelector(".msg.assistant:last-of-type");
      if (last && last.textContent.includes("thinking")) last.remove();
      appendMessage("assistant", `Invalid JSON response`);
      return;
    }

    // remove "thinking" placeholder
    const thinking = chatWindow.querySelector(".msg.assistant:last-of-type");
    if (thinking && thinking.textContent.includes("thinking")) thinking.remove();

    // Typical OpenAI Chat Completions shape: data.choices[0].message.content
    const assistantMsg =
      data?.choices?.[0]?.message?.content ||
      data?.choices?.[0]?.text ||
      JSON.stringify(data);

    appendMessage("assistant", assistantMsg);

  } catch (err) {
    const last = chatWindow.querySelector(".msg.assistant:last-of-type");
    if (last && last.textContent.includes("thinking")) last.remove();
    appendMessage("assistant", `Network error: ${err.message || err}`);
  }
});

