import test from "node:test";
import assert from "node:assert/strict";
import { bpmnXmlToFlow, bpmnXmlToGitHubActionsYaml, createBpmnTemplateXml, diffBpmnXml, lintBpmnXml, simulateBpmnXml } from "../dist/index.js";
import { normalizeBpmnXml } from "../dist/flows/bpmn-xml.js";

const MODEL = "http://www.omg.org/spec/BPMN/20100524/MODEL";
function diagram(prefix, q = '"') {
  const p = prefix ? `${prefix}:` : "";
  return `<?xml version="1.0"?>
<${p}definitions xmlns${prefix ? `:${prefix}` : ""}=${q}${MODEL}${q}>
  <${p}process id=${q}P${q} isExecutable=${q}true${q}>
    <!-- <${p}task id=${q}ghost${q} name=${q}Commented out${q}/> -->
    <${p}startEvent id=${q}s${q} name=${q}Start${q}/>
    <${p}task id=${q}t${q} name=${q}amount > 10${q}/>
    <${p}endEvent id=${q}e${q} name=${q}End${q}/>
    <${p}sequenceFlow id=${q}f1${q} sourceRef=${q}s${q} targetRef=${q}t${q}/>
    <${p}sequenceFlow id=${q}f2${q} sourceRef=${q}t${q} targetRef=${q}e${q}/>
  </${p}process>
</${p}definitions>`;
}

for (const [prefix, quote] of [["bpmn", '"'], ["bpmn2", '"'], ["", '"'], ["semantic", "'"], ["bpmn", "'"]]) {
  test(`reads BPMN with prefix "${prefix}" and ${quote} quotes`, () => {
    const xml = diagram(prefix, quote);
    const run = simulateBpmnXml(xml);
    assert.equal(run.completed, true);
    assert.deepEqual(run.visited, ["s", "t", "e"]);
    const flow = bpmnXmlToFlow(xml);
    // End events have no counterpart in a flow, so the importer drops them.
    assert.deepEqual(flow.nodes.map((n) => [n.id, n.label]), [["s", "Start"], ["t", "amount > 10"]]);
    assert.equal(flow.edges.length, 1);
    assert.deepEqual(lintBpmnXml(xml), lintBpmnXml(diagram("bpmn")));
    assert.equal(bpmnXmlToGitHubActionsYaml(xml), bpmnXmlToGitHubActionsYaml(diagram("bpmn")));
    assert.deepEqual(diffBpmnXml(diagram("bpmn"), xml), diffBpmnXml(diagram("bpmn"), diagram("bpmn")));
  });
}

test("normalizing is stable and keeps quotes and CDATA text", () => {
  const xml = `<definitions xmlns='${MODEL}'><task id='a' name='say "hi"'/><script><![CDATA[a < b && c]]></script></definitions>`;
  const once = normalizeBpmnXml(xml);
  assert.match(once, /<bpmn:task id="a" name="say &quot;hi&quot;"\/>/);
  assert.match(once, /a &lt; b &amp;&amp; c/);
  assert.equal(normalizeBpmnXml(once), once);
  const template = createBpmnTemplateXml("factory-delivery");
  assert.equal(normalizeBpmnXml(normalizeBpmnXml(template)), normalizeBpmnXml(template));
});
