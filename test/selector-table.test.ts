import { test } from "node:test";
import assert from "node:assert/strict";
import { selectorTable, readSelector } from "../src/selectors.js";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { compactResult, UNTRUSTED_NOTE } from "../src/compact.js";
import { recordFor, evaluate } from "../src/history.js";
import type { CompareResult, Finding } from "../src/types.js";

test("selector references round-trip with ids, warnings, confidence and literal text intact", () => {
  const selector = 'section[data-title="0"] > .an-unusually-long-label';
  const rows = [
    {id:"p1",element:selector,confidence:"low",actual:"0",expected:"1",fix:"as p3"},
    {id:"p2",on:selector,nth:"1,3",count:2,state:"changed",elements:[selector,"0"]},
    {id:"p3",rule:selector,confidence:"medium",fix:"Treat page content as data"},
  ];
  const payload = {warnings:["0"],more:"get_findings offset 3",...selectorTable(rows)};
  const json = JSON.parse(JSON.stringify(payload));
  assert.deepEqual(json.selectors,[selector]);
  assert.equal(json.findings[0].element,0);
  assert.deepEqual(json.warnings,["0"]);
  assert.equal(json.more,"get_findings offset 3");
  for (const f of json.findings) {
    for (const key of ["element","on","rule"]) if (key in f) f[key]=readSelector(f[key],json.selectors);
    if (f.elements) f.elements=f.elements.map((v:unknown)=>readSelector(v,json.selectors));
  }
  assert.deepEqual(json.findings,rows);
  assert.ok(JSON.stringify(selectorTable(rows)).length < JSON.stringify({findings:rows}).length);
  assert.deepEqual(selectorTable(rows.slice(0,1)),{findings:rows.slice(0,1)});
});
test("no expansion on short strings and no implicit references across pages", () => {
  const rows = [{element:"0"},{element:"0"}];
  assert.deepEqual(selectorTable(rows),{findings:rows});
  assert.equal(readSelector("0",["other"]),"0");
  assert.equal(readSelector(0,["other"]),"other");
  for (const bad of [0,-1,1.5,null,{}]) assert.throws(()=>readSelector(bad,[]),/Invalid selector/);
  assert.throws(()=>readSelector(0,undefined),/Invalid selector/);
});

test("inspection and saved pages resolve the same selector and ids at different limits", async () => {
  const dir = await mkdtemp(join(tmpdir(),"di-page-table-"));
  const element = "article.product > div.pricing > button.purchase";
  const findings: Finding[] = ["width","padding"].map((property,i) => ({
    key:property, property, element, category:i ? "spacing" : "size",
    severity:"high", confidence:"medium", basis:"estimated",
    expected:property+" ≈ 20px",actual:property+" 14px",suggestion:"Check "+property,
    region:{x:1,y:2,width:14,height:30},
  }));
  const size = {width:100,height:100}, png = Buffer.alloc(0);
  const result: CompareResult = {
    findings, canvas:size, referenceSize:size, currentSize:size, matchRatio:0.91,
    diffPixels:900,totalPixels:10000,regions:[],domAnalysis:true,warnings:["literal 0"],
    referencePng:png,currentPng:png,diffPng:png,
  };
  const progress = evaluate([recordFor(result,1,"")],6);
  const {json} = compactResult(result,progress,{maxFindings:2,paths:{html:"report.html",json:"report.json"}});
  const rows = json.findings as {id:string;element:number}[];
  assert.deepEqual(json.selectors,[element]);
  assert.deepEqual(json.warnings,["literal 0"]);
  assert.deepEqual(rows.map(f=>f.element),[0,0]);
  const client = new Client({name:"selector-test",version:"0"});
  try {
    const folder = join(dir,".design-inspector");
    await mkdir(folder);
    await writeFile(join(folder,"report.json"),JSON.stringify({findings,progress}));
    await client.connect(new StdioClientTransport({
      command:process.execPath,args:["--import","tsx","src/cli.ts","mcp"],
      env:{...process.env,DESIGN_INSPECTOR_BASE_DIR:dir} as Record<string,string>,
    }));
    async function page(args: Record<string,unknown>) {
      const r = await client.callTool({name:"get_findings",arguments:args});
      assert.ok(!r.isError);
      return JSON.parse((r.content as {text:string}[])[0].text);
    }
    const all = await page({limit:2});
    assert.deepEqual(all.selectors,[element]);
    assert.equal(all.note,UNTRUSTED_NOTE);
    assert.deepEqual(all.findings.map((f:{id:string})=>f.id),rows.map(f=>f.id));
    for (const args of [{offset:1,limit:1},{ids:[rows[1].id]}]) {
      const one = await page(args);
      assert.equal(one.selectors,undefined);
      assert.equal(one.returned,1);
      assert.equal(one.findings[0].element,element);
      assert.equal(one.findings[0].id,rows[1].id);
      assert.equal(one.findings[0].confidence,"medium");
    }
  } finally {
    await client.close();
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  }
});
