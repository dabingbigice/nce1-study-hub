"use strict";
// 运行真实笔译模块（不替换业务逻辑），用最小 DOM 驱动按钮行为。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const start = app.lastIndexOf("/* ---", app.indexOf("中英笔译训练引擎（全文翻译模式）"));
const end = app.lastIndexOf("/* ---", app.indexOf("课文新词（口语优先）：音标"));
assert.ok(start >= 0 && end > start);
function element() {
  const e = {children: [], dataset: {}, hidden: false, value: "", readOnly: false, scrollHeight: 130, style: {}, _text: "", _classes: new Set(), attributes: {},
    setAttribute(k, v) {this.attributes[k] = String(v);},
    getAttribute(k) {return this.attributes[k] ?? null;},
    appendChild(child) {if (child.fragment) this.children.push(...child.children); else this.children.push(child);},
    get textContent() {return this._text;}, set textContent(v) {this._text = String(v); this.children = [];},
    get innerHTML() {return "";}, set innerHTML(v) {this.children = [];},
    classList: {add(k) {e._classes.add(k);}, remove(k) {e._classes.delete(k);}, contains(k) {return e._classes.has(k);}, toggle(k,v) {v ? e._classes.add(k) : e._classes.delete(k);}}
  };return e;
}
const dom = Object.fromEntries(["translationInput","translationList","translationSource","translationScoreBanner","translationProgress","translationRevealBtn","translationHistory","translationHistoryToggle","translationHistoryList","translationHistoryCount","translationHistoryPager"].map(k=>[k,element()]));
dom.translationScoreBanner.hidden = true;
const state = {currentUnitId: 1, translationItems: [], translationResults: [], translationHistoryOpen: false, translationHistoryPage: 0};
const storage = new Map();
const localStorage = {getItem(k) {return storage.get(k) ?? null;}, setItem(k,v) {storage.set(k,String(v));}};
const refs = [{en:"A good day.", cn:"美好的一天。"},{en:"It is very nice.", cn:"它很好。"},{en:"Let us go home.", cn:"让我们回家。"}];
const context = {state,dom,localStorage, Book:{getBook(){return {key:"NCE2"};}},getUnitById(){return {titleEn:"",titleCn:""};},getActiveScriptLines(){return refs;},escapeHtml(v){return String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");},document:{createElement(){return element();},createDocumentFragment(){return {fragment:true,children:[],appendChild(c){this.children.push(c);}};}},announce(){},Date,Math,console};
vm.createContext(context);
vm.runInContext(app.slice(start,end)+"\nthis.api={renderTranslation,checkTranslationAnswers,revealTranslationAnswers,resetTranslation,handleTranslationInput};",context);
const api=context.api;
const tags=()=>dom.translationList.children.map(r=>r.children[1].children[0].textContent);
api.renderTranslation();
api.checkTranslationAnswers();
assert.equal(dom.translationScoreBanner.textContent,"先翻译再批改");
assert.equal(dom.translationList.children.length,0,"空白批改不泄露答案");
console.log("PASS 空白批改不泄露答案");
dom.translationInput.value="A good day. Let us go home.";api.handleTranslationInput();api.checkTranslationAnswers();
assert.deepEqual(tags(),["正确","未作答","正确"]);
assert.equal(dom.translationList.children[1].children[1].children.length,1,"未作答行没有参考答案正文");
assert.equal(dom.translationList.children[1].className,"translation-row is-unattempted","未作答行应与错译视觉状态区分");
console.log("PASS 漏句只标记未作答");
const previous=dom.translationScoreBanner.textContent;
api.revealTranslationAnswers();
assert.equal(dom.translationRevealBtn.getAttribute("aria-pressed"),"true");
assert.equal(dom.translationInput.readOnly,true);
api.revealTranslationAnswers();
assert.equal(dom.translationRevealBtn.getAttribute("aria-pressed"),"false");
assert.equal(dom.translationInput.value,"A good day. Let us go home.");
assert.equal(dom.translationScoreBanner.textContent,previous);
assert.deepEqual(tags(),["正确","未作答","正确"]);
console.log("PASS 显示隐藏答案恢复用户状态");
dom.translationInput.value="A good day. Let us go home tonight.";api.handleTranslationInput();
assert.equal(dom.translationScoreBanner.hidden,true);
assert.equal(dom.translationList.children.length,0);
api.checkTranslationAnswers();
assert.deepEqual(tags(),["正确","未作答","参考"]);
const history=JSON.parse(storage.get("nce2-translation-errors-1"));
assert.equal(history[0].errors[0].user,"Let us go home tonight");
api.checkTranslationAnswers();
assert.equal(JSON.parse(storage.get("nce2-translation-errors-1")).length,history.length,"重复批改未改动草稿不能重复记错");
console.log("PASS 改写后清除旧评分，多词写入错误复盘且重复批改不加次数");
api.resetTranslation();
assert.equal(dom.translationInput.value,"");
assert.equal(dom.translationList.children.length,0);
console.log("PASS 清空重做");
