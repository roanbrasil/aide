import { h, api, button } from "./ui.js";

export async function aylluPage() {
  const path = ".aide/mcp.json";
  let original = null;
  try {
    original = (await api("/api/file?path=" + encodeURIComponent(path))).content;
  } catch (error) {
    if (error.message !== "File not found") return [h("p", {}, error.message)];
  }
  let config;
  try {
    config = JSON.parse(original ?? '{"servers":{}}');
    if (!config.servers || typeof config.servers !== "object" || Array.isArray(config.servers)) throw Error();
  } catch {
    return [h("p", {}, "Repair .aide/mcp.json before configuring Ayllu. No settings were changed.")];
  }
  const saved = config.servers.ayllu;
  const arg = (key, fallback) => {
    const i = saved?.args?.indexOf(key) ?? -1;
    return i < 0 ? fallback : saved.args[i + 1];
  };
  const command = h("input", {value:saved?.command ?? "",placeholder:"/absolute/path/to/ayllu/ayllu"});
  const room = h("input", {value:arg("--room","kafka-demo")});
  const broker = h("select", {}, ["kafka","chaski"].map(b => h("option",{value:b},b)));
  broker.value = arg("--broker","kafka");
  const model = h("input", {value:saved?.env?.AYLLU_MODEL ?? "qwen3:4b-instruct-2507-q4_K_M"});
  const size = h("input", {type:"number",min:1,max:1024,value:saved?.env?.AYLLU_MESSAGE_KIB ?? "8"});
  const thread = h("input", {value:"chaski-lab"});
  const note = h("p", {role:"status"}, saved ? "Saved locally. Test the connection to verify tool discovery." : "Enter the trusted Ayllu executable path.");
  const link = h("a",{target:"_blank",rel:"noopener"}, "Open Mission Control ↗");
  const update = () => {link.href="http://127.0.0.1:18787/activity?thread="+encodeURIComponent(thread.value)};
  thread.oninput=update;
  update();
  const tools = ["inbox","discuss","usage","start_discussion"];
  const test = button("Test connection", async () => {
    test.disabled=true;
    note.textContent="Discovering tools…";
    try {
      const response=await api("/api/mcp/tools",{server:"ayllu",allowedTools:tools});
      const missing=tools.filter(t=>!response.tools.some(item=>item.name===t));
      note.textContent=missing.length ? "Missing tools · "+missing.join(", ") : "Connected · "+tools.join(" · ");
    } catch (err) {note.textContent=err.message}
    finally {test.disabled=false}
  });
  test.disabled=!saved;
  const save = button("Save settings", async () => {
    if (!/^(\/|[A-Za-z]:[\\/])/.test(command.value) || !/^[a-z][a-z0-9-]{0,48}$/.test(room.value)
      || !size.checkValidity() || !size.value || !model.value.trim() || !broker.value) {
      note.textContent="Use an absolute path, a lowercase room slug, a model and 1–1024 KiB.";
      return;
    }
    if (saved && (saved.transport!=="stdio" || saved.args?.[0]!=="mcp" || saved.args?.[1]!=="local")) {
      note.textContent="Existing ayllu entry uses a custom transport or role. Edit it manually.";
      return;
    }
    const entry={...saved,transport:"stdio",command:command.value.trim(),args:["mcp","local","--broker",broker.value,"--room",room.value],
      env:{...saved?.env,AYLLU_MODEL:model.value.trim(),AYLLU_MESSAGE_KIB:size.value},allowedTools:saved?.allowedTools ?? tools,timeoutMs:30000};
    const content=JSON.stringify({...config,servers:{...config.servers,ayllu:entry}}, null, 2)+"\n";
    try {
      await api("/api/file",{path,content,expected:original},"PUT");
      original=content;
      test.disabled=false;
      note.textContent="Saved to .aide/mcp.json. Test the connection.";
    } catch (err) { note.textContent=err.message; }
  },"primary");
  const field=(title,input)=>h("label",{},title,input);
  const form=h("div",{class:"ayllu-form"},field("Ayllu executable",command),field("Broker",broker),
    field("Room",room),field("Ollama model",model),field("Message limit (KiB)",size));
  form.oninput=()=>{test.disabled=true;note.textContent="Save before testing."};
  return [h("div",{class:"page-head"},h("h2",{},"Ayllu")),
    h("section",{class:"ayllu-panel"},h("h3",{},"Project connection"),
    h("p",{class:"dim"},"Connect this project to a running broker over MCP. Test starts the saved executable as the local participant."),
    form,h("div",{class:"ayllu-actions"},save,test),note),
    h("section",{class:"ayllu-panel"},h("h3",{},"Follow a discussion"),
    h("p",{class:"dim"},"Start Mission Control on port 18787 with the same broker and room."),
    h("div",{class:"ayllu-actions"},field("Thread",thread),link))];
}
