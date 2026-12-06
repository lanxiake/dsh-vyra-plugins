window.__ModuleLoader__.load({id:"dsh-vyra-media-studio",factory:(require)=>{const module={exports:{}};const exports=module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key2 of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key2) && key2 !== except)
        __defProp(to, key2, { get: () => from[key2], enumerable: !(desc = __getOwnPropDesc(from, key2)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// client/index.js
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);
var import_react14 = require("react");

// client/app.js
var import_react12 = require("react");

// client/api.js
var API_PREFIX = "/api/media-studio";
async function api(path, init = {}) {
  const method = init.method ?? "GET";
  const url = new URL(`${API_PREFIX}${path}`, window.location.origin);
  for (const [key2, value] of Object.entries(init.query ?? {})) {
    if (value !== void 0 && value !== null && value !== "") url.searchParams.set(key2, value);
  }
  const headers = { accept: "application/json" };
  const request = { method, headers, credentials: "same-origin" };
  if (init.body !== void 0 && method !== "GET") {
    headers["content-type"] = "application/json";
    request.body = JSON.stringify(init.body);
  }
  let response;
  try {
    response = await fetch(url, request);
  } catch (error) {
    return { ok: false, errors: [`\u8FDE\u4E0D\u4E0A\u5DE5\u4F5C\u53F0\uFF1A${error?.message ?? error}`] };
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, errors: [`\u8FD4\u56DE\u7684\u4E0D\u662F JSON\uFF08HTTP ${response.status}\uFF09`] };
  }
  if (!response.ok) {
    const message = payload?.error?.message ?? `HTTP ${response.status}`;
    return { ok: false, errors: [message], code: payload?.error?.code };
  }
  return payload;
}
var get = (path, query) => api(path, { query });
var post = (path, body) => api(path, { method: "POST", body });
var patch = (path, body) => api(path, { method: "PATCH", body });
var del = (path) => api(path, { method: "DELETE" });

// client/ui/kit.js
var import_react = require("react");
function Styles() {
  return (0, import_react.createElement)("style", null, STYLES);
}
var STYLES = `
.ms-root { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--dsw-alias-text-primary, inherit); }
.ms-toolbar { display: flex; align-items: center; gap: 8px; padding: 10px 16px; border-bottom: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); flex-wrap: wrap; }
.ms-toolbar h1 { font-size: 15px; margin: 0; font-weight: 600; }
.ms-toolbar .ms-sub { font-size: 12px; opacity: .62; }
.ms-spacer { flex: 1; }
.ms-body { flex: 1; min-height: 0; overflow: auto; padding: 14px 16px 48px; }
.ms-page { display: flex; flex-direction: column; gap: 12px; }
.ms-card { border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); border-radius: 12px; padding: 14px; background: var(--dsw-alias-bg-base, transparent); }
.ms-card > h3 { margin: 0 0 10px; font-size: 12px; font-weight: 600; opacity: .62; display: flex; align-items: center; gap: 8px; }
.ms-grid { display: grid; gap: 12px; }
.ms-grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.ms-grid.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.ms-grid.four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
@media (max-width: 900px) { .ms-grid.two, .ms-grid.three, .ms-grid.four { grid-template-columns: 1fr; } }
.ms-row { display: flex; align-items: center; gap: 8px; }
.ms-stack { display: flex; flex-direction: column; gap: 8px; }
.ms-muted { opacity: .62; font-size: 12px; }
.ms-empty { padding: 22px; text-align: center; font-size: 13px; opacity: .62; }

.ms-btn { appearance: none; cursor: pointer; border-radius: 9px; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); background: var(--dsw-alias-bg-base, transparent); color: inherit; font: inherit; font-size: 13px; padding: 5px 12px; white-space: nowrap; }
.ms-btn:hover { background: var(--dsw-alias-bg-subtle, rgba(127,127,127,.08)); }
.ms-btn[disabled] { opacity: .45; cursor: not-allowed; }
.ms-btn.ms-primary { background: var(--dsw-alias-accent-primary, #0a84ff); border-color: transparent; color: #fff; }
.ms-btn.ms-danger { color: var(--dsw-alias-danger-primary, #d1242f); border-color: color-mix(in srgb, var(--dsw-alias-danger-primary, #d1242f) 35%, transparent); }
.ms-btn.ms-small { font-size: 12px; padding: 3px 9px; }
.ms-btn.ms-ghost { border-color: transparent; }

.ms-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 11px; }
.ms-field > label { font-size: 12px; opacity: .62; }
.ms-field .ms-hint { font-size: 11px; opacity: .55; }
.ms-field .ms-error { font-size: 11px; color: var(--dsw-alias-danger-primary, #d1242f); }
.ms-input, .ms-select, .ms-textarea { width: 100%; box-sizing: border-box; font: inherit; font-size: 13px; padding: 6px 9px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); background: var(--dsw-alias-bg-base, transparent); color: inherit; }
.ms-textarea { min-height: 62px; resize: vertical; }
.ms-input.ms-invalid, .ms-select.ms-invalid, .ms-textarea.ms-invalid { border-color: var(--dsw-alias-danger-primary, #d1242f); }

.ms-seg { display: inline-flex; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); border-radius: 8px; overflow: hidden; }
.ms-seg button { appearance: none; cursor: pointer; border: 0; background: transparent; color: inherit; font: inherit; font-size: 12px; padding: 5px 11px; }
.ms-seg button[aria-pressed="true"] { background: var(--dsw-alias-accent-primary, #0a84ff); color: #fff; }
.ms-seg button[disabled] { opacity: .4; cursor: not-allowed; }

.ms-pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 11px; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); white-space: nowrap; }
.ms-pill.ms-ok { color: var(--dsw-alias-success-primary, #2ea043); }
.ms-pill.ms-warn { color: var(--dsw-alias-warning-primary, #b35900); }
.ms-pill.ms-bad { color: var(--dsw-alias-danger-primary, #d1242f); }

.ms-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.ms-table th, .ms-table td { text-align: left; padding: 7px 9px; border-bottom: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); vertical-align: top; }
.ms-table th { font-size: 12px; font-weight: 600; opacity: .62; }
.ms-table tbody tr:hover td { background: var(--dsw-alias-bg-subtle, rgba(127,127,127,.06)); }
.ms-cellnum { font-variant-numeric: tabular-nums; opacity: .62; }
.ms-actions { display: flex; gap: 4px; justify-content: flex-end; flex-wrap: wrap; }

.ms-mask { position: fixed; inset: 0; background: rgba(0,0,0,.38); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 60; }
.ms-modal { width: min(680px, 100%); max-height: 86vh; display: flex; flex-direction: column; border-radius: 14px; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); background: var(--dsw-alias-bg-elevated, #fff); color: inherit; box-shadow: 0 20px 60px rgba(0,0,0,.3); }
.ms-modal header { padding: 12px 15px; border-bottom: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); font-size: 14px; font-weight: 600; }
.ms-modal .ms-modal-body { padding: 14px 15px; overflow: auto; }
.ms-modal footer { padding: 10px 15px; border-top: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }

.ms-toast { position: fixed; right: 18px; bottom: 18px; padding: 9px 13px; border-radius: 9px; font-size: 13px; background: var(--dsw-alias-text-primary, #1d1d1f); color: var(--dsw-alias-bg-base, #fff); z-index: 80; max-width: 420px; }
.ms-toast.ms-bad { background: var(--dsw-alias-danger-primary, #d1242f); color: #fff; }

.ms-tabs { display: flex; gap: 4px; }
.ms-tabs button { appearance: none; cursor: pointer; border: 0; background: transparent; color: inherit; font: inherit; font-size: 13px; padding: 6px 11px; border-radius: 8px; opacity: .7; }
.ms-tabs button[aria-selected="true"] { background: var(--dsw-alias-bg-subtle, rgba(127,127,127,.1)); opacity: 1; font-weight: 600; }
`;
function Field({ label, hint, error, children }) {
  return (0, import_react.createElement)(
    "div",
    { className: "ms-field" },
    label ? (0, import_react.createElement)("label", null, label) : null,
    children,
    error ? (0, import_react.createElement)("div", { className: "ms-error" }, error) : null,
    hint && !error ? (0, import_react.createElement)("div", { className: "ms-hint" }, hint) : null
  );
}
function TextInput({ value, onChange, placeholder, invalid, ...rest }) {
  return (0, import_react.createElement)("input", {
    className: `ms-input${invalid ? " ms-invalid" : ""}`,
    type: "text",
    value: value ?? "",
    placeholder,
    onChange: (event) => onChange?.(event.target.value),
    ...rest
  });
}
function TextArea({ value, onChange, placeholder, rows }) {
  return (0, import_react.createElement)("textarea", {
    className: "ms-textarea",
    value: value ?? "",
    placeholder,
    rows,
    onChange: (event) => onChange?.(event.target.value)
  });
}
function Select({ value, onChange, options, placeholder }) {
  return (0, import_react.createElement)(
    "select",
    {
      className: "ms-select",
      value: value ?? "",
      onChange: (event) => onChange?.(event.target.value)
    },
    placeholder !== void 0 ? (0, import_react.createElement)("option", { value: "" }, placeholder) : null,
    options.map((option) => (0, import_react.createElement)("option", { key: option.value, value: option.value }, option.label))
  );
}
function Segmented({ value, options, onChange, disabledBelow }) {
  return (0, import_react.createElement)("div", { className: "ms-seg" }, options.map((option, index) => (0, import_react.createElement)("button", {
    key: option.value,
    type: "button",
    "aria-pressed": option.value === value,
    disabled: disabledBelow !== void 0 && index > disabledBelow,
    onClick: () => onChange?.(option.value)
  }, option.label)));
}
function Button({ children, onClick, variant, small, disabled, type = "button" }) {
  const classes = ["ms-btn"];
  if (variant) classes.push(`ms-${variant}`);
  if (small) classes.push("ms-small");
  return (0, import_react.createElement)("button", { type, className: classes.join(" "), onClick, disabled }, children);
}
function Pill({ children, tone }) {
  return (0, import_react.createElement)("span", { className: `ms-pill${tone ? ` ms-${tone}` : ""}` }, children);
}
function Card({ title, actions, children }) {
  return (0, import_react.createElement)(
    "section",
    { className: "ms-card" },
    title || actions ? (0, import_react.createElement)("h3", null, title, actions ? (0, import_react.createElement)("span", { className: "ms-spacer" }) : null, actions) : null,
    children
  );
}
function Empty({ children }) {
  return (0, import_react.createElement)("div", { className: "ms-empty" }, children);
}
function Dialog({ title, children, onClose, footer }) {
  const bodyRef = (0, import_react.useRef)(null);
  (0, import_react.useEffect)(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    document.addEventListener("keydown", onKeyDown);
    const first = bodyRef.current?.querySelector("input, textarea, select");
    if (first instanceof HTMLElement) first.focus();
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  return (0, import_react.createElement)(
    "div",
    { className: "ms-mask", onMouseDown: (event) => {
      if (event.target === event.currentTarget) onClose?.();
    } },
    (0, import_react.createElement)(
      "div",
      { className: "ms-modal", role: "dialog", "aria-modal": true },
      (0, import_react.createElement)("header", null, title),
      (0, import_react.createElement)("div", { className: "ms-modal-body", ref: bodyRef }, children),
      footer ? (0, import_react.createElement)("footer", null, footer) : null
    )
  );
}
function useToast() {
  const [message, setMessage] = (0, import_react.useState)(null);
  const timer = (0, import_react.useRef)(null);
  const show = (0, import_react.useCallback)((text, bad = false) => {
    setMessage({ text, bad });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 2600);
  }, []);
  (0, import_react.useEffect)(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const node = message ? (0, import_react.createElement)("div", { className: `ms-toast${message.bad ? " ms-bad" : ""}`, role: "status" }, message.text) : null;
  return { show, node };
}

// client/pages/account.js
var import_react2 = require("react");
function splitList(text) {
  return String(text ?? "").split(/[，,]/u).map((part) => part.trim()).filter(Boolean);
}
function blank(account) {
  return {
    name: account?.name ?? "",
    who: account?.positioning?.who ?? "",
    situation: account?.positioning?.situation ?? "",
    step: account?.positioning?.step ?? "",
    redLines: (account?.redLines ?? []).join("\uFF0C"),
    tone: account?.tone ?? ""
  };
}
function AccountPage({ state, reload, toast }) {
  const account = state?.account ?? null;
  const [form, setForm] = (0, import_react2.useState)(() => blank(account));
  const [errors, setErrors] = (0, import_react2.useState)({});
  const [pillarOpen, setPillarOpen] = (0, import_react2.useState)(false);
  const [factText, setFactText] = (0, import_react2.useState)("");
  (0, import_react2.useEffect)(() => {
    setForm(blank(account));
  }, [account?.id, account?.updatedAt]);
  const personas = state?.accounts ? [] : [];
  const [personaList, setPersonaList] = (0, import_react2.useState)([]);
  (0, import_react2.useEffect)(() => {
    if (!state?.activeAccountId) return;
    let live = true;
    get("/assets/personas", { accountId: state.activeAccountId }).then((answer) => {
      if (live && answer?.ok) setPersonaList(answer.items);
    });
    return () => {
      live = false;
    };
  }, [state?.activeAccountId, state?.counts?.personas]);
  const set = (key2) => (value) => setForm((current) => ({ ...current, [key2]: value }));
  const save = (0, import_react2.useCallback)(async () => {
    const payload = {
      name: form.name,
      who: form.who,
      situation: form.situation,
      step: form.step,
      redLines: splitList(form.redLines),
      tone: form.tone
    };
    if (account?.id) payload.id = account.id;
    const answer = account?.id ? await patch(`/accounts/${account.id}`, payload) : await post("/accounts", payload);
    if (!answer?.ok) {
      const text = (answer?.errors ?? []).join("\uFF1B");
      const next = {};
      for (const key2 of ["who", "situation", "step"]) {
        if (text.includes(key2)) next[key2] = "\u8FD9\u4E00\u683C\u4E0D\u80FD\u7A7A";
      }
      setErrors(next);
      toast(text || "\u4FDD\u5B58\u5931\u8D25", true);
      return;
    }
    setErrors({});
    toast(account?.id ? "\u753B\u50CF\u5DF2\u4FDD\u5B58" : "\u8D26\u53F7\u5DF2\u521B\u5EFA");
    await reload();
  }, [account?.id, form, reload, toast]);
  const addFact = (0, import_react2.useCallback)(async () => {
    if (!account?.id) return;
    const answer = await post(`/accounts/${account.id}/facts`, { text: factText });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u6DFB\u52A0\u5931\u8D25"]).join("\uFF1B"), true);
    setFactText("");
    toast("\u5DF2\u6DFB\u52A0\u4E00\u6761\u4E8B\u5B9E");
    await reload();
  }, [account?.id, factText, reload, toast]);
  const removeFact = (0, import_react2.useCallback)(async (factId) => {
    if (!account?.id) return;
    const answer = await del(`/accounts/${account.id}/facts/${factId}`);
    if (!answer?.ok) return toast("\u5220\u9664\u5931\u8D25", true);
    await reload();
  }, [account?.id, reload, toast]);
  const removePillar = (0, import_react2.useCallback)(async (pillar) => {
    if (!account?.id) return;
    const pillars = account.pillars.filter((entry) => entry.id !== pillar.id);
    const answer = await patch(`/accounts/${account.id}`, {
      name: account.name,
      who: account.positioning.who,
      situation: account.positioning.situation,
      step: account.positioning.step,
      redLines: account.redLines,
      pillars
    });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u5220\u9664\u5931\u8D25"]).join("\uFF1B"), true);
    await reload();
  }, [account, reload, toast]);
  if (!account) {
    return (0, import_react2.createElement)(
      "div",
      { className: "ms-page" },
      (0, import_react2.createElement)(
        Card,
        { title: "\u5EFA\u4E00\u4E2A\u8D26\u53F7" },
        (0, import_react2.createElement)(
          "div",
          { className: "ms-grid two" },
          (0, import_react2.createElement)(Field, { label: "\u8D26\u53F7\u540D\u5B57" }, (0, import_react2.createElement)(TextInput, { value: form.name, onChange: set("name"), placeholder: "\u4F8B\u5982\uFF1A\u6211\u7684 DSH \u63D2\u4EF6\u53F7" })),
          (0, import_react2.createElement)(Field, { label: "\u8BED\u6C14\uFF08\u53EF\u9009\uFF09" }, (0, import_react2.createElement)(TextInput, { value: form.tone, onChange: set("tone"), placeholder: "\u4F8B\u5982\uFF1A\u52A1\u5B9E\uFF0C\u4E0D\u5E9F\u8BDD" }))
        ),
        (0, import_react2.createElement)("div", { className: "ms-muted", style: { margin: "4px 0 8px" } }, "\u5B9A\u4F4D\u53E5\u4E09\u683C\uFF0C\u7F3A\u4E00\u4E0D\u53EF\uFF1A"),
        (0, import_react2.createElement)(Field, { label: "\u8C01", error: errors.who }, (0, import_react2.createElement)(TextInput, { value: form.who, onChange: set("who"), invalid: !!errors.who, placeholder: "\u4E0D\u61C2\u6280\u672F\u7684\u804C\u573A\u4EBA" })),
        (0, import_react2.createElement)(Field, { label: "\u5728\u4EC0\u4E48\u5904\u5883\u4E0B", error: errors.situation }, (0, import_react2.createElement)(TextInput, { value: form.situation, onChange: set("situation"), invalid: !!errors.situation, placeholder: "\u88AB\u6BCF\u5468\u91CD\u590D\u7684\u8868\u683C\u6D3B\u62D6\u4F4F\u65F6" })),
        (0, import_react2.createElement)(Field, { label: "\u6211\u5E2E\u4ED6\u628A\u54EA\u4E00\u6B65\u89E3\u51B3\u6389", error: errors.step }, (0, import_react2.createElement)(TextInput, { value: form.step, onChange: set("step"), invalid: !!errors.step, placeholder: "\u5148\u628A\u90A3\u4EFD\u8868\u8DD1\u901A" })),
        (0, import_react2.createElement)(
          Field,
          { label: "\u7EA2\u7EBF\uFF08\u9017\u53F7\u5206\u9694\uFF0C\u81F3\u5C11\u4E00\u6761\uFF09", hint: "\u8FD9\u662F\u4F60\u627F\u8BFA\u4E0D\u505A\u7684\u4E8B\uFF0C\u4F8B\u5982\u300C\u4E0D\u5199\u5938\u5927\u627F\u8BFA\u300D" },
          (0, import_react2.createElement)(TextInput, { value: form.redLines, onChange: set("redLines"), placeholder: "\u4E0D\u5199\u5938\u5927\u627F\u8BFA\uFF0C\u4E0D\u7F16\u7528\u6237\u6848\u4F8B" })
        ),
        (0, import_react2.createElement)(Button, { variant: "primary", onClick: save }, "\u521B\u5EFA\u8D26\u53F7")
      )
    );
  }
  return (0, import_react2.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react2.createElement)(
      "div",
      { className: "ms-grid two" },
      (0, import_react2.createElement)(
        Card,
        { title: "\u5B9A\u4F4D\u53E5\uFF08\u4E09\u683C\u7F3A\u4E00\u4E0D\u53EF\uFF09" },
        (0, import_react2.createElement)(Field, { label: "\u8C01", error: errors.who }, (0, import_react2.createElement)(TextInput, { value: form.who, onChange: set("who"), invalid: !!errors.who })),
        (0, import_react2.createElement)(Field, { label: "\u5728\u4EC0\u4E48\u5904\u5883\u4E0B", error: errors.situation }, (0, import_react2.createElement)(TextInput, { value: form.situation, onChange: set("situation"), invalid: !!errors.situation })),
        (0, import_react2.createElement)(Field, { label: "\u6211\u5E2E\u4ED6\u628A\u54EA\u4E00\u6B65\u89E3\u51B3\u6389", error: errors.step }, (0, import_react2.createElement)(TextInput, { value: form.step, onChange: set("step"), invalid: !!errors.step })),
        (0, import_react2.createElement)(Field, { label: "\u8D26\u53F7\u540D\u5B57" }, (0, import_react2.createElement)(TextInput, { value: form.name, onChange: set("name") })),
        (0, import_react2.createElement)(Field, { label: "\u7EA2\u7EBF\uFF08\u9017\u53F7\u5206\u9694\uFF09" }, (0, import_react2.createElement)(TextInput, { value: form.redLines, onChange: set("redLines") })),
        (0, import_react2.createElement)(Button, { variant: "primary", onClick: save }, "\u4FDD\u5B58\u753B\u50CF")
      ),
      (0, import_react2.createElement)(
        Card,
        {
          title: "\u5185\u5BB9\u652F\u67F1",
          actions: (0, import_react2.createElement)(Button, { small: true, onClick: () => setPillarOpen(true) }, "\uFF0B \u652F\u67F1")
        },
        account.pillars.length === 0 ? (0, import_react2.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u652F\u67F1\u3002\u652F\u67F1\u5FC5\u987B\u6302\u53D7\u4F17\uFF0C\u5426\u5219\u4F1A\u9000\u5316\u6210\u680F\u76EE\u540D\u3002") : account.pillars.map((pillar) => (0, import_react2.createElement)(
          "div",
          { key: pillar.id, className: "ms-card", style: { marginBottom: 8, padding: 10 } },
          (0, import_react2.createElement)(
            "div",
            { className: "ms-row" },
            (0, import_react2.createElement)("b", null, pillar.name),
            (0, import_react2.createElement)("span", { className: "ms-spacer" }),
            (0, import_react2.createElement)(Button, { small: true, variant: "danger", onClick: () => removePillar(pillar) }, "\u5220")
          ),
          (0, import_react2.createElement)(
            "div",
            { className: "ms-muted", style: { marginTop: 4 } },
            "\u53D7\u4F17\uFF1A",
            pillar.personaIds.map((id) => personaList.find((p) => p.id === id)?.name ?? "\uFF08\u5DF2\u5220\u9664\uFF09").join(" / ") || "\u2014"
          )
        ))
      )
    ),
    (0, import_react2.createElement)(
      Card,
      {
        title: "\u5DF2\u9A8C\u8BC1\u4E8B\u5B9E\uFF08\u5F52\u56E0\u4F1A\u5199\u8FDB\u6765\uFF09"
      },
      (0, import_react2.createElement)(
        "div",
        { className: "ms-row", style: { marginBottom: 10 } },
        (0, import_react2.createElement)(
          "div",
          { style: { flex: 1 } },
          (0, import_react2.createElement)(TextInput, { value: factText, onChange: setFactText, placeholder: "\u4E00\u6761\u4F60\u9A8C\u8BC1\u8FC7\u7684\u7ED3\u8BBA\uFF0C\u4F8B\u5982\uFF1A\u5904\u5883\u5F00\u5934\u7684\u5B8C\u8BFB\u7387\u66F4\u9AD8" })
        ),
        (0, import_react2.createElement)(Button, { onClick: addFact }, "\u6DFB\u52A0")
      ),
      account.facts.length === 0 ? (0, import_react2.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u4E8B\u5B9E\u3002\u7CFB\u7EDF\u4E0D\u4F1A\u81EA\u5DF1\u5F80\u8FD9\u91CC\u585E\u4E1C\u897F \u2014\u2014 \u8981\u4E48\u4F60\u624B\u5199\uFF0C\u8981\u4E48\u5F52\u56E0\u540E\u91C7\u7EB3\u3002") : account.facts.map((fact) => (0, import_react2.createElement)(
        "div",
        {
          key: fact.id,
          style: { display: "flex", gap: 8, alignItems: "flex-start", padding: "6px 0", borderTop: "1px solid var(--dsw-alias-border-subtle, #e6e6ec)" }
        },
        (0, import_react2.createElement)(
          "div",
          { style: { flex: 1 } },
          (0, import_react2.createElement)("div", null, fact.text),
          (0, import_react2.createElement)("div", { className: "ms-muted" }, `${fact.origin === "attribution" ? "\u6765\u81EA\u5F52\u56E0" : "\u624B\u52A8\u6DFB\u52A0"} \xB7 \u6210\u7ACB ${fact.times} \u6B21`)
        ),
        (0, import_react2.createElement)(Button, { small: true, variant: "danger", onClick: () => removeFact(fact.id) }, "\u5220")
      ))
    ),
    pillarOpen ? (0, import_react2.createElement)(PillarDialog, {
      accountId: account.id,
      account,
      personas: personaList,
      onClose: () => setPillarOpen(false),
      onSaved: async () => {
        setPillarOpen(false);
        toast("\u652F\u67F1\u5DF2\u6DFB\u52A0");
        await reload();
      },
      toast
    }) : null
  );
}
function PillarDialog({ accountId, account, personas, onClose, onSaved, toast }) {
  const [name, setName] = (0, import_react2.useState)("");
  const [picked, setPicked] = (0, import_react2.useState)([]);
  const [error, setError] = (0, import_react2.useState)("");
  const submit = async () => {
    if (!name.trim()) return setError("\u7ED9\u652F\u67F1\u8D77\u4E2A\u540D\u5B57");
    if (picked.length === 0) return setError("\u652F\u67F1\u5FC5\u987B\u6302\u53D7\u4F17\uFF0C\u5426\u5219\u4F1A\u9000\u5316\u6210\u680F\u76EE\u540D");
    const pillars = [
      ...account.pillars,
      { id: `new-${Date.now()}`, name: name.trim(), personaIds: picked }
    ];
    const answer = await patch(`/accounts/${accountId}`, {
      name: account.name,
      who: account.positioning.who,
      situation: account.positioning.situation,
      step: account.positioning.step,
      redLines: account.redLines,
      pillars
    });
    if (!answer?.ok) return setError((answer?.errors ?? ["\u4FDD\u5B58\u5931\u8D25"]).join("\uFF1B"));
    await onSaved();
  };
  return (0, import_react2.createElement)(
    Dialog,
    {
      title: "\u65B0\u589E\u652F\u67F1",
      onClose,
      footer: [(0, import_react2.createElement)(Button, { key: "c", onClick: onClose }, "\u53D6\u6D88"), (0, import_react2.createElement)(Button, { key: "s", variant: "primary", onClick: submit }, "\u4FDD\u5B58")]
    },
    (0, import_react2.createElement)(Field, { label: "\u652F\u67F1\u540D", error }, (0, import_react2.createElement)(TextInput, { value: name, onChange: setName, placeholder: "\u4F8B\u5982\uFF1A\u628A\u91CD\u590D\u6D3B\u81EA\u52A8\u5316" })),
    (0, import_react2.createElement)("div", { className: "ms-muted", style: { margin: "6px 0" } }, "\u670D\u52A1\u54EA\u4E9B\u53D7\u4F17\uFF08\u81F3\u5C11\u4E00\u4E2A\uFF09\uFF1A"),
    personas.length === 0 ? (0, import_react2.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u53D7\u4F17\u3002\u5148\u53BB\u300C\u8D44\u4EA7\u5E93\u300D\u5EFA\u4E00\u4E2A\u3002") : personas.map((persona) => (0, import_react2.createElement)(
      "label",
      {
        key: persona.id,
        style: { display: "flex", gap: 8, alignItems: "center", padding: "5px 0", cursor: "pointer" }
      },
      (0, import_react2.createElement)("input", {
        type: "checkbox",
        checked: picked.includes(persona.id),
        onChange: (event) => setPicked((current) => event.target.checked ? [...current, persona.id] : current.filter((id) => id !== persona.id))
      }),
      (0, import_react2.createElement)(
        "div",
        null,
        (0, import_react2.createElement)("b", null, persona.name),
        (0, import_react2.createElement)("span", { className: "ms-muted" }, `\u3000${persona.role}`)
      )
    ))
  );
}

// client/pages/assets.js
var import_react3 = require("react");
var KINDS = [
  { id: "persona", label: "\u53D7\u4F17" },
  { id: "angle", label: "\u89D2\u5EA6" },
  { id: "hook", label: "\u94A9\u5B50" },
  { id: "series", label: "\u7CFB\u5217" }
];
var ANGLE_TYPES = [
  { value: "scene", label: "\u573A\u666F" },
  { value: "compare", label: "\u5BF9\u6BD4" },
  { value: "demo", label: "\u6F14\u793A" }
];
var ATTENTIONS = [
  { value: "situation", label: "\u5904\u5883\u8BA4\u9886" },
  { value: "gap", label: "\u7F3A\u53E3\u7275\u5F15" },
  { value: "verdict", label: "\u5224\u65AD\u5F85\u9A8C" }
];
var HOOK_MAX = 25;
function blank2(kind) {
  if (kind === "persona") return { name: "", role: "", situation: "", words: "", pains: "", tone: "" };
  if (kind === "angle") return { name: "", type: "scene", hook: "", fits: "" };
  if (kind === "hook") return { text: "", attention: "gap", supports: "" };
  return { name: "", goal: "" };
}
function toForm(kind, item) {
  if (!item) return blank2(kind);
  if (kind === "persona") {
    return {
      name: item.name,
      role: item.role,
      situation: item.situation,
      words: (item.words ?? []).join("\uFF0C"),
      pains: (item.pains ?? []).join("\uFF0C"),
      tone: item.tone ?? ""
    };
  }
  if (kind === "angle") {
    return { name: item.name, type: item.type, hook: item.hook ?? "", fits: (item.fits ?? []).join("\uFF0C") };
  }
  if (kind === "hook") return { text: item.text, attention: item.attention, supports: item.supports ?? "" };
  return { name: item.name, goal: item.goal ?? "" };
}
function AssetsPage({ state, reload, toast }) {
  const [kind, setKind] = (0, import_react3.useState)("persona");
  const [items, setItems] = (0, import_react3.useState)([]);
  const [loading, setLoading] = (0, import_react3.useState)(true);
  const [editing, setEditing] = (0, import_react3.useState)(null);
  const [personas, setPersonas] = (0, import_react3.useState)([]);
  const accountId = state?.activeAccountId ?? null;
  const load = (0, import_react3.useCallback)(async () => {
    if (!accountId) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const [list, audience] = await Promise.all([
      get(`/assets/${KINDS.find((entry) => entry.id === kind).id}`, { accountId }),
      get("/assets/persona", { accountId })
    ]);
    if (list?.ok) setItems(list.items);
    else if (list?.errors) toast(list.errors[0], true);
    if (audience?.ok) setPersonas(audience.items);
    setLoading(false);
  }, [accountId, kind, toast]);
  (0, import_react3.useEffect)(() => {
    load();
  }, [load]);
  const personaName = (0, import_react3.useMemo)(() => {
    const map = new Map(personas.map((persona) => [persona.id, persona.name]));
    return (id) => map.get(id) ?? "\uFF08\u5DF2\u5220\u9664\uFF09";
  }, [personas]);
  const remove = (0, import_react3.useCallback)(async (item) => {
    const answer = await del(`/assets/${kind}/${item.id}`);
    if (!answer?.ok) return toast((answer?.errors ?? ["\u5220\u9664\u5931\u8D25"]).join("\uFF1B"), true);
    const usage = answer.usage ?? {};
    const touched = (usage.ideas?.length ?? 0) + (usage.drafts?.length ?? 0);
    toast(touched > 0 ? `\u5DF2\u5220\u9664\uFF0C${touched} \u5904\u5F15\u7528\u5DF2\u89E3\u9664` : "\u5DF2\u5220\u9664");
    await load();
    await reload();
  }, [kind, load, reload, toast]);
  const label = KINDS.find((entry) => entry.id === kind).label;
  return (0, import_react3.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react3.createElement)(
      "div",
      { className: "ms-row", style: { marginBottom: 10 } },
      (0, import_react3.createElement)("div", { className: "ms-tabs" }, KINDS.map((entry) => (0, import_react3.createElement)("button", {
        key: entry.id,
        type: "button",
        "aria-selected": entry.id === kind,
        onClick: () => setKind(entry.id)
      }, entry.label))),
      (0, import_react3.createElement)("span", { className: "ms-spacer" }),
      (0, import_react3.createElement)(Button, { variant: "primary", onClick: () => setEditing({ mode: "create" }) }, `\uFF0B \u65B0\u5EFA${label}`)
    ),
    (0, import_react3.createElement)(
      Card,
      null,
      loading ? (0, import_react3.createElement)(Empty, null, "\u8F7D\u5165\u4E2D\u2026") : items.length === 0 ? (0, import_react3.createElement)(Empty, null, emptyHint(kind)) : (0, import_react3.createElement)(
        "table",
        { className: "ms-table" },
        (0, import_react3.createElement)("thead", null, (0, import_react3.createElement)("tr", null, columnsFor(kind, personaName).map((column) => (0, import_react3.createElement)("th", { key: column.key, style: column.style }, column.label)))),
        (0, import_react3.createElement)("tbody", null, items.map((item) => (0, import_react3.createElement)(
          "tr",
          { key: item.id },
          columnsFor(kind, personaName).map((column) => (0, import_react3.createElement)(
            "td",
            { key: column.key, className: column.numeric ? "ms-cellnum" : void 0 },
            column.render(item)
          )),
          (0, import_react3.createElement)("td", null, (0, import_react3.createElement)(
            "div",
            { className: "ms-actions" },
            (0, import_react3.createElement)(Button, { small: true, onClick: () => setEditing({ mode: "edit", item }) }, "\u6539"),
            (0, import_react3.createElement)(Button, { small: true, variant: "danger", onClick: () => remove(item) }, "\u5220")
          ))
        )))
      )
    ),
    editing ? (0, import_react3.createElement)(AssetDialog, {
      kind,
      item: editing.item,
      personas,
      accountId,
      onClose: () => setEditing(null),
      onSaved: async () => {
        setEditing(null);
        toast("\u5DF2\u4FDD\u5B58");
        await load();
        await reload();
      },
      toast
    }) : null
  );
}
function emptyHint(kind) {
  if (kind === "persona") return "\u8FD8\u6CA1\u6709\u53D7\u4F17\u3002\u53D7\u4F17\u8981\u5E26\u4ED6\u4F1A\u641C\u7684\u539F\u8BDD \u2014\u2014 \u94A9\u5B50\u662F\u5BF9\u7740\u539F\u8BDD\u5199\u7684\u3002";
  if (kind === "angle") return "\u8FD8\u6CA1\u6709\u89D2\u5EA6\u3002\u89D2\u5EA6\u662F\u4E00\u4E2A\u53EF\u590D\u7528\u7684\u5207\u5165\u65B9\u5F0F\uFF0C\u6BD4\u5982\u300C\u5904\u5883\u5F00\u573A \u2192 \u4E09\u6B65\u64CD\u4F5C\u300D\u3002";
  if (kind === "hook") return "\u8FD8\u6CA1\u6709\u94A9\u5B50\u3002\u94A9\u5B50\u4E0D\u8D85\u8FC7 25 \u5B57\uFF0C\u5E76\u8981\u5199\u6E05\u6B63\u6587\u600E\u4E48\u63A5\u4F4F\u5B83\u3002";
  return "\u8FD8\u6CA1\u6709\u7CFB\u5217\u3002\u7CFB\u5217\u8BA9\u8FDE\u7EED\u51E0\u7BC7\u5185\u5BB9\u6709\u4E00\u4E2A\u5171\u540C\u76EE\u6807\u3002";
}
function columnsFor(kind, personaName) {
  if (kind === "persona") {
    return [
      { key: "name", label: "\u53D7\u4F17", render: (item) => (0, import_react3.createElement)("b", null, item.name) },
      { key: "role", label: "\u8EAB\u4EFD", render: (item) => item.role },
      { key: "situation", label: "\u5904\u5883", render: (item) => item.situation || "\u2014" },
      { key: "words", label: "\u4ED6\u4F1A\u641C\u7684\u539F\u8BDD", render: (item) => (0, import_react3.createElement)("span", { className: "ms-muted" }, (item.words ?? []).map((word) => `\u300C${word}\u300D`).join(" ") || "\u2014") },
      { key: "pains", label: "\u75DB\u70B9", render: (item) => (0, import_react3.createElement)("span", { className: "ms-muted" }, (item.pains ?? []).join("\u3001") || "\u2014") }
    ];
  }
  if (kind === "angle") {
    return [
      { key: "name", label: "\u89D2\u5EA6", render: (item) => (0, import_react3.createElement)("b", null, item.name) },
      { key: "type", label: "\u7C7B\u578B", render: (item) => ANGLE_TYPES.find((entry) => entry.value === item.type)?.label ?? item.type },
      { key: "hook", label: "\u94A9\u5B50\u6A21\u677F", render: (item) => (0, import_react3.createElement)("span", { className: "ms-muted" }, item.hook || "\u2014") },
      { key: "fits", label: "\u9002\u914D\u53D7\u4F17", render: (item) => (0, import_react3.createElement)("span", { className: "ms-muted" }, (item.fits ?? []).map(personaName).join(" / ") || "\u2014") },
      { key: "uses", label: "\u7528\u8FC7", numeric: true, render: (item) => String(item.uses ?? 0) }
    ];
  }
  if (kind === "hook") {
    return [
      { key: "text", label: "\u94A9\u5B50", render: (item) => (0, import_react3.createElement)("b", null, item.text) },
      { key: "length", label: "\u5B57\u6570", numeric: true, render: (item) => String(item.text.length) },
      { key: "attention", label: "\u62BC\u4EC0\u4E48", render: (item) => ATTENTIONS.find((entry) => entry.value === item.attention)?.label ?? "\u2014" },
      { key: "supports", label: "\u6B63\u6587\u600E\u4E48\u63A5\u4F4F", render: (item) => (0, import_react3.createElement)("span", { className: "ms-muted" }, item.supports || "\u2014") },
      { key: "uses", label: "\u7528\u8FC7", numeric: true, render: (item) => String(item.uses ?? 0) },
      { key: "best", label: "\u6700\u597D\u70B9\u51FB\u7387", numeric: true, render: (item) => item.best ? `${(item.best.ctr * 100).toFixed(1)}%` : "\u2014" }
    ];
  }
  return [
    { key: "name", label: "\u7CFB\u5217", render: (item) => (0, import_react3.createElement)("b", null, item.name) },
    { key: "goal", label: "\u76EE\u6807", render: (item) => (0, import_react3.createElement)("span", { className: "ms-muted" }, item.goal || "\u2014") }
  ];
}
function AssetDialog({ kind, item, personas, accountId, onClose, onSaved, toast }) {
  const [form, setForm] = (0, import_react3.useState)(() => toForm(kind, item));
  const [error, setError] = (0, import_react3.useState)("");
  const set = (key2) => (value) => setForm((current) => ({ ...current, [key2]: value }));
  const submit = async () => {
    const payload = { accountId, ...form };
    if (item?.id) payload.id = item.id;
    if (kind === "hook") {
      const length = form.text.trim().length;
      if (length === 0) return setError("\u5199\u4E00\u53E5\u94A9\u5B50");
      if (length > HOOK_MAX) return setError(`${length} \u5B57\uFF0C\u8D85\u8FC7 ${HOOK_MAX} \u5B57`);
    }
    if (kind === "persona" && (!form.name.trim() || !form.role.trim())) return setError("\u540D\u5B57\u548C\u8EAB\u4EFD\u90FD\u8981\u586B");
    if (kind === "angle" && !form.name.trim()) return setError("\u7ED9\u8FD9\u4E2A\u89D2\u5EA6\u8D77\u4E2A\u540D\u5B57");
    if (kind === "series" && !form.name.trim()) return setError("\u7ED9\u8FD9\u4E2A\u7CFB\u5217\u8D77\u4E2A\u540D\u5B57");
    const answer = await post(`/assets/${kind}`, payload);
    if (!answer?.ok) return setError((answer?.errors ?? ["\u4FDD\u5B58\u5931\u8D25"]).join("\uFF1B"));
    await onSaved();
  };
  const title = `${item ? "\u7F16\u8F91" : "\u65B0\u5EFA"}${KINDS.find((entry) => entry.id === kind).label}`;
  return (0, import_react3.createElement)(
    Dialog,
    {
      title,
      onClose,
      footer: [(0, import_react3.createElement)(Button, { key: "c", onClick: onClose }, "\u53D6\u6D88"), (0, import_react3.createElement)(Button, { key: "s", variant: "primary", onClick: submit }, "\u4FDD\u5B58")]
    },
    error ? (0, import_react3.createElement)("div", { className: "ms-field" }, (0, import_react3.createElement)("div", { className: "ms-error" }, error)) : null,
    kind === "persona" ? (0, import_react3.createElement)(
      "div",
      null,
      (0, import_react3.createElement)(
        "div",
        { className: "ms-grid two" },
        (0, import_react3.createElement)(Field, { label: "\u77ED\u540D\u5B57" }, (0, import_react3.createElement)(TextInput, { value: form.name, onChange: set("name"), placeholder: "\u62A5\u8868\u5C97\u884C\u653F" })),
        (0, import_react3.createElement)(Field, { label: "\u8EAB\u4EFD / \u5C97\u4F4D" }, (0, import_react3.createElement)(TextInput, { value: form.role, onChange: set("role"), placeholder: "\u884C\u653F / \u8FD0\u8425" }))
      ),
      (0, import_react3.createElement)(Field, { label: "\u5904\u5883", hint: "\u4ED6\u5728\u4EC0\u4E48\u65F6\u5019\u3001\u88AB\u4EC0\u4E48\u62D6\u4F4F" }, (0, import_react3.createElement)(TextInput, { value: form.situation, onChange: set("situation"), placeholder: "\u6BCF\u5468\u4E00\u65E9\u4E0A\u8981\u4EA4\u5468\u62A5\uFF0C\u6570\u636E\u6563\u5728\u4E09\u4E2A\u7CFB\u7EDF" })),
      (0, import_react3.createElement)(Field, { label: "\u4ED6\u4F1A\u641C\u7684\u539F\u8BDD\uFF08\u9017\u53F7\u5206\u9694\uFF09", hint: "\u7167\u6284\uFF0C\u4E0D\u8981\u6982\u62EC\u3002\u94A9\u5B50\u662F\u5BF9\u7740\u539F\u8BDD\u5199\u7684\u3002" }, (0, import_react3.createElement)(TextInput, { value: form.words, onChange: set("words"), placeholder: "\u5468\u62A5\u6570\u636E\u600E\u4E48\u81EA\u52A8\u6C47\u603B\uFF0C\u6BCF\u5929\u624B\u52A8\u7C98\u8D34\u8868\u683C\u592A\u6D6A\u8D39\u65F6\u95F4" })),
      (0, import_react3.createElement)(Field, { label: "\u75DB\u70B9\uFF08\u9017\u53F7\u5206\u9694\uFF09" }, (0, import_react3.createElement)(TextInput, { value: form.pains, onChange: set("pains"), placeholder: "\u8868\u683C\u5F0F\u4E0D\u7EDF\u4E00\uFF0C\u603B\u5728\u91CD\u590D\u7C98" }))
    ) : null,
    kind === "angle" ? (0, import_react3.createElement)(
      "div",
      null,
      (0, import_react3.createElement)(Field, { label: "\u89D2\u5EA6\u540D\u5B57" }, (0, import_react3.createElement)(TextInput, { value: form.name, onChange: set("name"), placeholder: "\u5904\u5883\u5F00\u573A \u2192 \u4E09\u6B65\u64CD\u4F5C" })),
      (0, import_react3.createElement)(Field, { label: "\u7C7B\u578B" }, (0, import_react3.createElement)(Segmented, { value: form.type, options: ANGLE_TYPES, onChange: set("type") })),
      (0, import_react3.createElement)(Field, { label: "\u94A9\u5B50\u6A21\u677F\uFF08\u53EF\u9009\uFF09" }, (0, import_react3.createElement)(TextInput, { value: form.hook, onChange: set("hook"), placeholder: "\u6BCF\u5468\u4E00\u65E9\u4E0A\u7B2C\u4E00\u4EF6\u4E8B\uFF0C\u662F\u2026" }))
    ) : null,
    kind === "hook" ? (0, import_react3.createElement)(
      "div",
      null,
      (0, import_react3.createElement)(
        Field,
        { label: `\u94A9\u5B50\uFF08\u2264${HOOK_MAX} \u5B57\uFF09`, hint: `${form.text.trim().length} \u5B57` },
        (0, import_react3.createElement)(TextInput, { value: form.text, onChange: set("text"), placeholder: "\u5468\u62A5\u6211\u505A\u4E86\u4E2A\u4E1C\u897F\u8BA9\u5B83\u81EA\u5DF1\u8DD1" })
      ),
      (0, import_react3.createElement)(Field, { label: "\u62BC\u4EC0\u4E48" }, (0, import_react3.createElement)(Segmented, { value: form.attention, options: ATTENTIONS, onChange: set("attention") })),
      (0, import_react3.createElement)(Field, { label: "\u6B63\u6587\u600E\u4E48\u63A5\u4F4F\u5B83" }, (0, import_react3.createElement)(TextInput, { value: form.supports, onChange: set("supports"), placeholder: "\u7B2C\u4E00\u6BB5\u76F4\u63A5\u8BF4\u5468\u4E00\u65E9\u4E0A\u7684\u5904\u5883" }))
    ) : null,
    kind === "series" ? (0, import_react3.createElement)(
      "div",
      null,
      (0, import_react3.createElement)(Field, { label: "\u7CFB\u5217\u540D" }, (0, import_react3.createElement)(TextInput, { value: form.name, onChange: set("name"), placeholder: "\u8868\u683C\u81EA\u52A8\u5316\u7CFB\u5217" })),
      (0, import_react3.createElement)(Field, { label: "\u8FD9\u4E2A\u7CFB\u5217\u60F3\u8FBE\u6210\u4EC0\u4E48" }, (0, import_react3.createElement)(TextArea, { value: form.goal, onChange: set("goal"), placeholder: "\u8BA9\u884C\u653F\u5C97\u610F\u8BC6\u5230\u91CD\u590D\u52B3\u52A8\u53EF\u4EE5\u6D88\u5931" }))
    ) : null
  );
}

// client/pages/discover.js
var import_react4 = require("react");
var CHANNELS = [
  { value: "xiaohongshu", label: "\u5C0F\u7EA2\u4E66\uFF08\u9700\u767B\u5F55\uFF09" },
  { value: "bilibili", label: "B\u7AD9" },
  { value: "web", label: "\u7F51\u9875" }
];
var STATUS = {
  new: { label: "\u672A\u62C6\u89E3", tone: "" },
  torn: { label: "\u62C6\u89E3\u4E2D", tone: "warn" },
  used: { label: "\u5DF2\u7528\u8FC7", tone: "ok" },
  ignored: { label: "\u5DF2\u5FFD\u7565", tone: "" }
};
function DiscoverPage({ state, reload, toast, onOpenTeardown }) {
  const accountId = state?.activeAccountId ?? null;
  const [items, setItems] = (0, import_react4.useState)([]);
  const [loading, setLoading] = (0, import_react4.useState)(true);
  const [query, setQuery] = (0, import_react4.useState)("");
  const [channel, setChannel] = (0, import_react4.useState)("xiaohongshu");
  const [probe, setProbe] = (0, import_react4.useState)(null);
  const [busy, setBusy] = (0, import_react4.useState)(false);
  const [editing, setEditing] = (0, import_react4.useState)(null);
  const load = (0, import_react4.useCallback)(async () => {
    if (!accountId) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const answer = await get("/discoveries", { accountId });
    if (answer?.ok) setItems(answer.items);
    else if (answer?.errors) toast(answer.errors[0], true);
    setLoading(false);
  }, [accountId, toast]);
  (0, import_react4.useEffect)(() => {
    load();
  }, [load]);
  const checkReach = (0, import_react4.useCallback)(async () => {
    const answer = await post("/discoveries/probe", {});
    if (answer?.ok) setProbe(answer);
  }, []);
  (0, import_react4.useEffect)(() => {
    checkReach();
  }, [checkReach]);
  const runSearch = (0, import_react4.useCallback)(async () => {
    if (!query.trim()) return toast("\u5148\u5199\u4E00\u4E2A\u5173\u952E\u8BCD", true);
    setBusy(true);
    const answer = await post("/discoveries/search", { accountId, query, channel });
    setBusy(false);
    if (!answer?.ok) return toast((answer?.errors ?? ["\u641C\u7D22\u5931\u8D25"])[0], true);
    toast(`\u641C\u5230 ${answer.items.length} \u6761\uFF0C\u65B0\u5165\u5E93 ${answer.items.filter((item) => item.status === "new").length} \u6761`);
    await load();
    await reload();
  }, [accountId, channel, load, query, reload, toast]);
  const readOne = (0, import_react4.useCallback)(async (item) => {
    if (!item.url) return toast("\u8FD9\u6761\u6CA1\u6709\u94FE\u63A5\uFF0C\u8BF7\u76F4\u63A5\u7C98\u8D34\u6B63\u6587", true);
    setBusy(true);
    const answer = await post("/discoveries/read", { accountId, url: item.url, platform: item.platform });
    setBusy(false);
    if (!answer?.ok) return toast((answer?.errors ?? ["\u8BFB\u4E0D\u5230"])[0], true);
    toast("\u5DF2\u8BFB\u5165\u6B63\u6587");
    await load();
  }, [accountId, load, toast]);
  const setStatus = (0, import_react4.useCallback)(async (item, status) => {
    const answer = await post(`/discoveries/${item.id}/status`, { accountId, status });
    if (!answer?.ok) return toast("\u66F4\u65B0\u5931\u8D25", true);
    await load();
  }, [accountId, load, toast]);
  const openTeardown = (0, import_react4.useCallback)(async (item) => {
    const answer = await post("/teardowns", { accountId, discoveryId: item.id });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u5F00\u62C6\u89E3\u5931\u8D25"])[0], true);
    await load();
    onOpenTeardown?.(answer.item);
  }, [accountId, load, onOpenTeardown, toast]);
  const remove = (0, import_react4.useCallback)(async (item) => {
    const answer = await patch(`/discoveries/${item.id}`, { title: item.title });
    await setStatus(item, "ignored");
  }, [setStatus]);
  if (!accountId) return null;
  return (0, import_react4.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react4.createElement)(
      Card,
      { title: "\u4ECE\u8FD9\u91CC\u8BFB\u5916\u9762\u7684\u5185\u5BB9" },
      (0, import_react4.createElement)(
        "div",
        { className: "ms-row", style: { marginBottom: 8 } },
        (0, import_react4.createElement)(
          "div",
          { style: { width: 170 } },
          (0, import_react4.createElement)(Select, { value: channel, onChange: setChannel, options: CHANNELS })
        ),
        (0, import_react4.createElement)(
          "div",
          { style: { flex: 1 } },
          (0, import_react4.createElement)(TextInput, { value: query, onChange: setQuery, placeholder: "\u641C\u5173\u952E\u8BCD\uFF0C\u4F8B\u5982\u300C\u5468\u62A5 \u81EA\u52A8\u5316\u300D" })
        ),
        (0, import_react4.createElement)(Button, { variant: "primary", onClick: runSearch, disabled: busy }, busy ? "\u5904\u7406\u4E2D\u2026" : "\u641C\u7D22"),
        (0, import_react4.createElement)(Button, { onClick: () => setEditing({ mode: "paste" }) }, "\uFF0B \u7C98\u8D34\u4E00\u6761")
      ),
      probe ? (0, import_react4.createElement)(
        "div",
        { className: "ms-muted" },
        probe.installed ? `Agent Reach \u5DF2\u5C31\u7EEA${probe.channels?.length ? ` \xB7 \u53EF\u7528\u6E20\u9053\uFF1A${probe.channels.slice(0, 8).join(" / ")}` : ""}` : `\u6CA1\u6709\u68C0\u6D4B\u5230 Agent Reach \u2014\u2014 ${probe.hint ?? ""}\u3002\u88C5\u4E0A\u4E4B\u540E\u53EF\u4EE5\u81EA\u52A8\u641C\u7D22\u4E0E\u6293\u53D6\uFF0C\u73B0\u5728\u4E5F\u80FD\u624B\u52A8\u7C98\u8D34\u3002`
      ) : (0, import_react4.createElement)("div", { className: "ms-muted" }, "\u6B63\u5728\u68C0\u67E5 Agent Reach\u2026")
    ),
    (0, import_react4.createElement)(
      Card,
      null,
      loading ? (0, import_react4.createElement)(Empty, null, "\u8F7D\u5165\u4E2D\u2026") : items.length === 0 ? (0, import_react4.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u7EBF\u7D22\u3002\u641C\u4E00\u4E2A\u5173\u952E\u8BCD\uFF0C\u6216\u8005\u628A\u770B\u5230\u7684\u7206\u6B3E\u7C98\u8FDB\u6765\u3002") : (0, import_react4.createElement)(
        "table",
        { className: "ms-table" },
        (0, import_react4.createElement)("thead", null, (0, import_react4.createElement)(
          "tr",
          null,
          (0, import_react4.createElement)("th", { style: { width: 80 } }, "\u5E73\u53F0"),
          (0, import_react4.createElement)("th", null, "\u6807\u9898 / \u6458\u8981"),
          (0, import_react4.createElement)("th", { style: { width: 64 } }, "\u4E92\u52A8"),
          (0, import_react4.createElement)("th", { style: { width: 80 } }, "\u72B6\u6001"),
          (0, import_react4.createElement)("th", { style: { width: 220 } }, "")
        )),
        (0, import_react4.createElement)("tbody", null, items.map((item) => (0, import_react4.createElement)(
          "tr",
          { key: item.id },
          (0, import_react4.createElement)("td", null, item.platform || "\u2014"),
          (0, import_react4.createElement)(
            "td",
            null,
            (0, import_react4.createElement)("div", null, item.title),
            (0, import_react4.createElement)(
              "div",
              { className: "ms-muted" },
              item.blockedReason ? (0, import_react4.createElement)("span", { style: { color: "var(--dsw-alias-danger-primary, #d1242f)" } }, `\u6293\u53D6\u5931\u8D25\uFF1A${item.blockedReason}`) : (item.excerpt || item.body || "").slice(0, 80) || "\u2014"
            )
          ),
          (0, import_react4.createElement)("td", { className: "ms-cellnum" }, item.stats?.likes ? String(item.stats.likes) : "\u2014"),
          (0, import_react4.createElement)("td", null, (0, import_react4.createElement)(Pill, { tone: STATUS[item.status]?.tone }, STATUS[item.status]?.label ?? item.status)),
          (0, import_react4.createElement)("td", null, (0, import_react4.createElement)(
            "div",
            { className: "ms-actions" },
            item.url ? (0, import_react4.createElement)(Button, { small: true, onClick: () => readOne(item), disabled: busy }, "\u8BFB\u6B63\u6587") : null,
            item.status !== "ignored" ? (0, import_react4.createElement)(Button, { small: true, onClick: () => openTeardown(item) }, "\u5F00\u62C6\u89E3") : null,
            (0, import_react4.createElement)(Button, { small: true, onClick: () => setStatus(item, "ignored") }, "\u5FFD\u7565"),
            (0, import_react4.createElement)(Button, { small: true, variant: "danger", onClick: () => remove(item) }, "\u5220")
          ))
        )))
      )
    ),
    editing ? (0, import_react4.createElement)(PasteDialog, {
      accountId,
      onClose: () => setEditing(null),
      onSaved: async () => {
        setEditing(null);
        toast("\u5DF2\u5165\u5E93");
        await load();
        await reload();
      }
    }) : null
  );
}
function PasteDialog({ accountId, onClose, onSaved }) {
  const [form, setForm] = (0, import_react4.useState)({ platform: "\u5C0F\u7EA2\u4E66", title: "", excerpt: "", url: "" });
  const [error, setError] = (0, import_react4.useState)("");
  const set = (key2) => (value) => setForm((current) => ({ ...current, [key2]: value }));
  const submit = async () => {
    if (!form.title.trim()) return setError("\u6807\u9898\u5FC5\u586B");
    const answer = await post("/discoveries", { accountId, ...form });
    if (!answer?.ok) return setError((answer?.errors ?? ["\u4FDD\u5B58\u5931\u8D25"]).join("\uFF1B"));
    await onSaved();
  };
  return (0, import_react4.createElement)(
    Dialog,
    {
      title: "\u7C98\u8D34\u4E00\u6761\u7EBF\u7D22",
      onClose,
      footer: [(0, import_react4.createElement)(Button, { key: "c", onClick: onClose }, "\u53D6\u6D88"), (0, import_react4.createElement)(Button, { key: "s", variant: "primary", onClick: submit }, "\u5165\u5E93")]
    },
    error ? (0, import_react4.createElement)("div", { className: "ms-field" }, (0, import_react4.createElement)("div", { className: "ms-error" }, error)) : null,
    (0, import_react4.createElement)(Field, { label: "\u5E73\u53F0" }, (0, import_react4.createElement)(TextInput, { value: form.platform, onChange: set("platform") })),
    (0, import_react4.createElement)(Field, { label: "\u6807\u9898" }, (0, import_react4.createElement)(TextInput, { value: form.title, onChange: set("title"), placeholder: "\u7167\u6284\u539F\u6807\u9898" })),
    (0, import_react4.createElement)(Field, { label: "\u94FE\u63A5\uFF08\u53EF\u9009\uFF09" }, (0, import_react4.createElement)(TextInput, { value: form.url, onChange: set("url"), placeholder: "https://\u2026" })),
    (0, import_react4.createElement)(Field, { label: "\u6B63\u6587 / \u6458\u8981" }, (0, import_react4.createElement)(TextArea, { value: form.excerpt, onChange: set("excerpt"), rows: 5 }))
  );
}

// client/pages/teardown.js
var import_react5 = require("react");
var LAYERS = [
  { id: "audience", label: "1 \u4EBA\u7FA4\u5C42" },
  { id: "hook", label: "2 \u94A9\u5B50\u5C42" },
  { id: "structure", label: "3 \u7ED3\u6784\u5C42" },
  { id: "action", label: "4 \u52A8\u4F5C\u5C42" },
  { id: "distribution", label: "5 \u5206\u53D1\u5C42" }
];
var CREDIBILITY = [
  { value: "reciprocity", label: "\u4E92\u60E0" },
  { value: "authority", label: "\u6743\u5A01" },
  { value: "social", label: "\u793E\u4F1A\u8BA4\u540C" },
  { value: "other", label: "\u5176\u5B83" }
];
var SIGNALS = [
  { value: "click", label: "\u70B9\u51FB\u7387" },
  { value: "completion", label: "\u5B8C\u8BFB\u7387" },
  { value: "engagement", label: "\u4E92\u52A8\u7387" }
];
var GAP_SIZE = [
  { value: "small", label: "\u8FC7\u5C0F" },
  { value: "right", label: "\u5408\u9002" },
  { value: "wide", label: "\u8FC7\u5BBD" }
];
var GAP_REAL = [
  { value: "real", label: "\u771F\u7F3A\u53E3" },
  { value: "fake", label: "\u5047\u7F3A\u53E3" }
];
function TeardownPage({ state, reload, toast, focus }) {
  const accountId = state?.activeAccountId ?? null;
  const [items, setItems] = (0, import_react5.useState)([]);
  const [currentId, setCurrentId] = (0, import_react5.useState)(null);
  const [layer, setLayer] = (0, import_react5.useState)("audience");
  const [draft, setDraft] = (0, import_react5.useState)(null);
  const [personas, setPersonas] = (0, import_react5.useState)([]);
  const [splitOpen, setSplitOpen] = (0, import_react5.useState)(false);
  const load = (0, import_react5.useCallback)(async () => {
    if (!accountId) return;
    const [list, audience] = await Promise.all([
      get("/teardowns", { accountId }),
      get("/assets/persona", { accountId })
    ]);
    if (list?.ok) {
      setItems(list.items);
      setCurrentId((current2) => {
        if (current2 && list.items.some((item) => item.id === current2)) return current2;
        if (focus && list.items.some((item) => item.id === focus)) return focus;
        return list.items[0]?.id ?? null;
      });
    }
    if (audience?.ok) setPersonas(audience.items);
  }, [accountId, focus]);
  (0, import_react5.useEffect)(() => {
    load();
  }, [load]);
  const current = (0, import_react5.useMemo)(() => items.find((item) => item.id === currentId) ?? null, [items, currentId]);
  (0, import_react5.useEffect)(() => {
    if (!current) {
      setDraft(null);
      return;
    }
    setDraft(structuredClone(current.layers[layer]));
  }, [current?.id, current?.completedAt, layer]);
  const setField = (key2, value) => setDraft((existing) => ({ ...existing ?? {}, [key2]: value }));
  const saveLayer = (0, import_react5.useCallback)(async () => {
    if (!current || !draft) return;
    const answer = await patch(`/teardowns/${current.id}/layers/${layer}`, { accountId, ...draft });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u4FDD\u5B58\u5931\u8D25"]).join("\uFF1B"), true);
    toast("\u8FD9\u4E00\u5C42\u5DF2\u4FDD\u5B58");
    await load();
  }, [accountId, current, draft, layer, load, toast]);
  const complete = (0, import_react5.useCallback)(async () => {
    if (!current) return;
    const answer = await post(`/teardowns/${current.id}/complete`, { accountId });
    if (!answer?.ok) {
      const list = (answer?.missing ?? []).slice(0, 3).map((entry) => entry.message).join("\uFF1B");
      return toast(list || (answer?.errors ?? ["\u8FD8\u5DEE\u4E00\u4E9B"]).join("\uFF1B"), true);
    }
    toast("\u62C6\u89E3\u5B8C\u6210\uFF0C\u5DF2\u751F\u6210\u7ED3\u6784\u6A21\u578B");
    await load();
    await reload();
  }, [accountId, current, load, reload, toast]);
  const removeTeardown = (0, import_react5.useCallback)(async () => {
    if (!current) return;
    const answer = await del(`/teardowns/${current.id}?accountId=${accountId}`);
    if (!answer?.ok) return toast("\u5220\u9664\u5931\u8D25", true);
    toast(answer.cited?.length ? `\u5DF2\u5220\u9664\uFF0C${answer.cited.length} \u6761\u9009\u9898\u7684\u6765\u6E90\u4F1A\u6807\u7EA2` : "\u5DF2\u5220\u9664");
    setCurrentId(null);
    await load();
    await reload();
  }, [accountId, current, load, reload, toast]);
  if (!accountId) return null;
  if (items.length === 0) {
    return (0, import_react5.createElement)("div", { className: "ms-page" }, (0, import_react5.createElement)(
      Card,
      null,
      (0, import_react5.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u62C6\u89E3\u3002\u53BB\u300C\u53D1\u73B0\u300D\u6311\u4E00\u6761\u7EBF\u7D22\u5F00\u62C6\uFF0C\u6216\u8005\u5728\u8FD9\u91CC\u65B0\u5EFA\u4E00\u4E2A\u3002")
    ));
  }
  return (0, import_react5.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react5.createElement)(
      "div",
      { className: "ms-row", style: { marginBottom: 10 } },
      (0, import_react5.createElement)(
        "div",
        { style: { minWidth: 240 } },
        (0, import_react5.createElement)(Select, {
          value: currentId ?? "",
          onChange: setCurrentId,
          options: items.map((item) => ({
            value: item.id,
            label: `${item.complete ? "\u2713 " : ""}${item.title.slice(0, 24)}`
          }))
        })
      ),
      current?.complete ? (0, import_react5.createElement)(Pill, { tone: "ok" }, "\u5DF2\u5B8C\u6210") : (0, import_react5.createElement)(Pill, { tone: "warn" }, "\u672A\u5B8C\u6210"),
      (0, import_react5.createElement)("span", { className: "ms-spacer" }),
      (0, import_react5.createElement)(Button, { small: true, variant: "danger", onClick: removeTeardown }, "\u5220\u9664")
    ),
    current && draft ? (0, import_react5.createElement)(
      "div",
      { style: { display: "flex", gap: 12, alignItems: "flex-start" } },
      (0, import_react5.createElement)(
        "div",
        { style: { width: 190, flex: "0 0 auto" } },
        (0, import_react5.createElement)("div", { className: "ms-stack" }, LAYERS.map((entry) => {
          const status = current.layerStatus?.[entry.id];
          return (0, import_react5.createElement)(
            "button",
            {
              key: entry.id,
              type: "button",
              className: "ms-btn",
              style: {
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderColor: layer === entry.id ? "var(--dsw-alias-accent-primary, #0a84ff)" : void 0
              },
              onClick: () => setLayer(entry.id)
            },
            (0, import_react5.createElement)("span", null, entry.label),
            (0, import_react5.createElement)(Pill, { tone: status?.complete ? "ok" : void 0 }, status?.complete ? "\u5DF2\u586B" : "\u5F85\u8865")
          );
        }))
      ),
      (0, import_react5.createElement)(
        "div",
        { style: { flex: 1, minWidth: 0 } },
        (0, import_react5.createElement)(
          Card,
          { title: LAYERS.find((entry) => entry.id === layer)?.label },
          renderLayer(layer, draft, setField, personas),
          (0, import_react5.createElement)(
            "div",
            { className: "ms-row", style: { marginTop: 10 } },
            (0, import_react5.createElement)(Button, { variant: "primary", onClick: saveLayer }, "\u4FDD\u5B58\u8FD9\u4E00\u5C42"),
            (0, import_react5.createElement)(Button, { onClick: complete }, "\u5B8C\u6210\u62C6\u89E3")
          )
        ),
        current.structureModel ? (0, import_react5.createElement)(
          Card,
          { title: "\u4EA7\u51FA\uFF1A\u7ED3\u6784\u6A21\u578B", actions: (0, import_react5.createElement)(Button, { small: true, onClick: () => setSplitOpen(true) }, "\u7528\u5B83\u65B0\u5EFA\u9009\u9898") },
          (0, import_react5.createElement)(
            "div",
            { className: "ms-row", style: { flexWrap: "wrap", gap: 6 } },
            current.structureModel.skeleton.map((step, index) => (0, import_react5.createElement)(Pill, { key: step + index }, `${index + 1}. ${step}`))
          ),
          (0, import_react5.createElement)(
            "div",
            { className: "ms-muted", style: { marginTop: 6 } },
            `\u7F3A\u53E3\u7C7B\u578B\uFF1A${current.structureModel.gapType} \xB7 \u7ED9\u51FA\u53BB\u7684\u7269\uFF1A${current.structureModel.offer}`
          )
        ) : null
      )
    ) : null,
    splitOpen && current ? (0, import_react5.createElement)(SplitDialog, {
      accountId,
      teardownId: current.id,
      personas,
      suggested: current.layers.audience.personaId,
      onClose: () => setSplitOpen(false),
      onDone: async (count) => {
        setSplitOpen(false);
        toast(`\u5DF2\u751F\u6210 ${count} \u6761\u9009\u9898`);
        await load();
        await reload();
      }
    }) : null
  );
}
function renderLayer(layer, draft, setField, personas) {
  if (layer === "audience") {
    return (0, import_react5.createElement)(
      "div",
      null,
      (0, import_react5.createElement)(
        Field,
        { label: "\u8FD9\u5C42\u4EBA\u7FA4\u5BF9\u5E94\u54EA\u4E2A\u53D7\u4F17" },
        (0, import_react5.createElement)(Select, {
          value: draft.personaId ?? "",
          onChange: (value) => setField("personaId", value || void 0),
          placeholder: "\uFF08\u672A\u6307\u5B9A\uFF09",
          options: personas.map((persona) => ({ value: persona.id, label: persona.name }))
        })
      ),
      (0, import_react5.createElement)(
        Field,
        { label: "\u843D\u70B9\u53E5", hint: "\u5224\u522B\u6807\u51C6\uFF1A\u628A\u8FD9\u6761\u5185\u5BB9\u539F\u5C01\u4E0D\u52A8\u53D1\u7ED9\u53E6\u4E00\u4E2A\u4EBA\u7FA4\uFF0C\u8FD8\u6210\u7ACB\u5417\uFF1F" },
        (0, import_react5.createElement)(TextArea, { value: draft.sentence, onChange: (value) => setField("sentence", value) })
      ),
      (0, import_react5.createElement)(
        Field,
        { label: "\u539F\u8BDD\uFF08\u641C\u7684\u65F6\u5019\u4F1A\u6572\u7684\u8BCD\uFF09", hint: "\u539F\u8BDD\u53EA\u80FD\u9760\u8BC1\u636E\uFF1A\u7FFB\u8BC4\u8BBA\u533A\u3001\u7FFB\u540C\u7C7B\u5185\u5BB9\u7684\u63D0\u95EE" },
        (0, import_react5.createElement)(TextInput, { value: draft.raw, onChange: (value) => setField("raw", value) })
      )
    );
  }
  if (layer === "hook") {
    return (0, import_react5.createElement)(
      "div",
      null,
      (0, import_react5.createElement)(Field, { label: "\u5C01\u9762\u539F\u6587" }, (0, import_react5.createElement)(TextInput, { value: draft.cover, onChange: (value) => setField("cover", value) })),
      (0, import_react5.createElement)(Field, { label: "\u6807\u9898\u539F\u6587" }, (0, import_react5.createElement)(TextInput, { value: draft.title, onChange: (value) => setField("title", value) })),
      (0, import_react5.createElement)(Field, { label: "\u6B63\u6587\u7B2C\u4E00\u884C" }, (0, import_react5.createElement)(TextInput, { value: draft.first, onChange: (value) => setField("first", value) })),
      (0, import_react5.createElement)(Field, { label: "\u771F\u7F3A\u53E3 / \u5047\u7F3A\u53E3" }, (0, import_react5.createElement)(Segmented, { value: draft.real, options: GAP_REAL, onChange: (value) => setField("real", value) })),
      (0, import_react5.createElement)(Field, { label: "\u7F3A\u53E3\u5927\u5C0F" }, (0, import_react5.createElement)(Segmented, { value: draft.gapSize, options: GAP_SIZE, onChange: (value) => setField("gapSize", value) })),
      (0, import_react5.createElement)(
        Field,
        { label: "\u5224\u65AD\u4F9D\u636E\uFF08\u7F3A\u53E3\u91CC\u6709\u6CA1\u6709\u4E00\u4E2A\u5177\u4F53\u7684\u4E1C\u897F\uFF09" },
        (0, import_react5.createElement)(TextInput, { value: draft.reasoning, onChange: (value) => setField("reasoning", value) })
      )
    );
  }
  if (layer === "structure") {
    const rows = draft.rows ?? [];
    const setRow = (index, key2, value) => {
      const next = rows.map((row, position) => position === index ? { ...row, [key2]: value } : row);
      setField("rows", next);
    };
    return (0, import_react5.createElement)(
      "div",
      null,
      (0, import_react5.createElement)(
        "div",
        { className: "ms-field" },
        (0, import_react5.createElement)("label", null, "\u9010\u6BB5\u6B20\u8D26\u8868"),
        (0, import_react5.createElement)(
          "table",
          { className: "ms-table" },
          (0, import_react5.createElement)("thead", null, (0, import_react5.createElement)(
            "tr",
            null,
            (0, import_react5.createElement)("th", { style: { width: 64 } }, "\u6BB5"),
            (0, import_react5.createElement)("th", null, "\u5151\u73B0\u4E86\u4E0A\u4E00\u6BB5\u7559\u4E0B\u7684\u4EC0\u4E48"),
            (0, import_react5.createElement)("th", null, "\u53C8\u65B0\u6B20\u4E0B\u4E86\u4EC0\u4E48"),
            (0, import_react5.createElement)("th", { style: { width: 48 } }, "")
          )),
          (0, import_react5.createElement)("tbody", null, rows.map((row, index) => (0, import_react5.createElement)(
            "tr",
            { key: index },
            (0, import_react5.createElement)("td", { className: "ms-muted" }, `\u7B2C ${index + 1} \u6BB5`),
            (0, import_react5.createElement)("td", null, (0, import_react5.createElement)(TextInput, {
              value: row.from,
              onChange: (value) => setRow(index, "from", value),
              placeholder: index === 0 ? "\uFF08\u5F00\u5934\u65E0\u6B20\u8D26\uFF09" : ""
            })),
            (0, import_react5.createElement)("td", null, (0, import_react5.createElement)(TextInput, { value: row.to, onChange: (value) => setRow(index, "to", value) })),
            (0, import_react5.createElement)("td", null, (0, import_react5.createElement)(Button, {
              small: true,
              variant: "danger",
              onClick: () => setField("rows", rows.filter((_, position) => position !== index))
            }, "\u5220"))
          )))
        ),
        (0, import_react5.createElement)(Button, { small: true, onClick: () => setField("rows", [...rows, { from: "", to: "" }]) }, "\uFF0B \u52A0\u4E00\u6BB5"),
        (0, import_react5.createElement)("div", { className: "ms-hint" }, "\u53F3\u680F\u8FDE\u7EED\u4E24\u683C\u4E3A\u7A7A\uFF0C\u8BF4\u660E\u90A3\u4E00\u6BB5\u53EA\u662F\u5728\u91CD\u590D\u3002")
      ),
      (0, import_react5.createElement)(Field, { label: "\u8FD9\u4E00\u8282\u7684\u5C0F\u7ED3" }, (0, import_react5.createElement)(TextInput, { value: draft.sentence, onChange: (value) => setField("sentence", value) }))
    );
  }
  if (layer === "action") {
    return (0, import_react5.createElement)(
      "div",
      null,
      (0, import_react5.createElement)(
        Field,
        { label: "\u8BFB\u8005\u62FF\u8D70\u7684\u90A3\u4EF6\u4E1C\u897F", hint: "\u8981\u5177\u4F53\u5230\u80FD\u6307\u8BA4\uFF1A\u4E00\u4EFD\u6E05\u5355\u3001\u4E00\u4E2A\u987A\u5E8F\u3001\u4E00\u53E5\u80FD\u8F6C\u8FF0\u7684\u8BDD" },
        (0, import_react5.createElement)(TextInput, { value: draft.takeaway, onChange: (value) => setField("takeaway", value) })
      ),
      (0, import_react5.createElement)(
        Field,
        { label: "\u5F15\u5BFC\u7684\u4E0B\u4E00\u6B65" },
        (0, import_react5.createElement)(TextInput, { value: draft.next, onChange: (value) => setField("next", value) })
      ),
      (0, import_react5.createElement)(
        Field,
        { label: "\u53EF\u4FE1\u5EA6\u6765\u81EA" },
        (0, import_react5.createElement)(Segmented, { value: draft.credibility, options: CREDIBILITY, onChange: (value) => setField("credibility", value) })
      ),
      (0, import_react5.createElement)(Field, { label: "\u5C0F\u7ED3" }, (0, import_react5.createElement)(TextInput, { value: draft.sentence, onChange: (value) => setField("sentence", value) }))
    );
  }
  return (0, import_react5.createElement)(
    "div",
    null,
    (0, import_react5.createElement)(Field, { label: "\u5185\u5BB9\u6807\u7B7E" }, (0, import_react5.createElement)(TextInput, { value: draft.contentTag, onChange: (value) => setField("contentTag", value) })),
    (0, import_react5.createElement)(Field, { label: "\u8D26\u53F7\u6807\u7B7E" }, (0, import_react5.createElement)(TextInput, { value: draft.accountTag, onChange: (value) => setField("accountTag", value) })),
    (0, import_react5.createElement)(
      Field,
      { label: "\u9760\u54EA\u4E00\u5C42\u4FE1\u53F7\u8FC7\u5173" },
      (0, import_react5.createElement)(Segmented, { value: draft.signal, options: SIGNALS, onChange: (value) => setField("signal", value) })
    ),
    (0, import_react5.createElement)(
      Field,
      { label: "\u4F9D\u636E", hint: "\u8BC4\u8BBA\u533A\u5728\u8FFD\u95EE\u7EC6\u8282 \u2192 \u5B8C\u8BFB\u7387\uFF1B\u8BC4\u8BBA\u533A\u5728\u8BF4\u300C\u6211\u4E5F\u8FD9\u6837\u300D\u2192 \u4E92\u52A8\u7387" },
      (0, import_react5.createElement)(TextInput, { value: draft.evidence, onChange: (value) => setField("evidence", value) })
    ),
    (0, import_react5.createElement)(Field, { label: "\u5C0F\u7ED3" }, (0, import_react5.createElement)(TextInput, { value: draft.sentence, onChange: (value) => setField("sentence", value) }))
  );
}
function SplitDialog({ accountId, teardownId, personas, suggested, onClose, onDone }) {
  const [picked, setPicked] = (0, import_react5.useState)(() => suggested ? [suggested] : []);
  const [error, setError] = (0, import_react5.useState)("");
  const submit = async () => {
    if (picked.length === 0) return setError("\u81F3\u5C11\u9009\u4E00\u4E2A\u53D7\u4F17");
    const answer = await post(`/teardowns/${teardownId}/split`, { accountId, personaIds: picked });
    if (!answer?.ok) return setError((answer?.errors ?? ["\u751F\u6210\u5931\u8D25"]).join("\uFF1B"));
    await onDone(answer.items.length);
  };
  return (0, import_react5.createElement)(
    Dialog,
    {
      title: "\u7528\u7ED3\u6784\u6A21\u578B\u751F\u6210\u9009\u9898",
      onClose,
      footer: [(0, import_react5.createElement)(Button, { key: "c", onClick: onClose }, "\u53D6\u6D88"), (0, import_react5.createElement)(Button, { key: "s", variant: "primary", onClick: submit }, "\u751F\u6210")]
    },
    (0, import_react5.createElement)(
      "div",
      { className: "ms-muted", style: { marginBottom: 8 } },
      "\u53EA\u6362\u7B2C 1 \u5C42\u4E0E\u7B2C 4 \u5C42\uFF1A\u6BCF\u4E2A\u53D7\u4F17\u751F\u6210\u4E00\u6761\u9009\u9898\uFF0C\u5171\u7528\u8FD9\u4E2A\u7ED3\u6784\u6A21\u578B\u3002"
    ),
    error ? (0, import_react5.createElement)("div", { className: "ms-error", style: { marginBottom: 8 } }, error) : null,
    personas.length === 0 ? (0, import_react5.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u53D7\u4F17\uFF0C\u5148\u53BB\u8D44\u4EA7\u5E93\u5EFA\u4E00\u4E2A\u3002") : personas.map((persona) => (0, import_react5.createElement)(
      "label",
      {
        key: persona.id,
        style: { display: "flex", gap: 8, alignItems: "center", padding: "5px 0", cursor: "pointer" }
      },
      (0, import_react5.createElement)("input", {
        type: "checkbox",
        checked: picked.includes(persona.id),
        onChange: (event) => setPicked((current) => event.target.checked ? [...current, persona.id] : current.filter((id) => id !== persona.id))
      }),
      (0, import_react5.createElement)("div", null, (0, import_react5.createElement)("b", null, persona.name), (0, import_react5.createElement)("span", { className: "ms-muted" }, `\u3000${persona.situation ?? ""}`))
    ))
  );
}

// client/pages/ideas.js
var import_react6 = require("react");
var STATUS2 = [
  { value: "todo", label: "\u5F85\u5199" },
  { value: "writing", label: "\u5728\u5199" },
  { value: "published", label: "\u5DF2\u53D1" }
];
var STATUS_TONE = { todo: void 0, writing: "warn", published: void 0 };
function sourceLabel(idea, teardowns, discoveries) {
  const kind = idea.source?.kind;
  if (kind === "manual") return "\u624B\u52A8";
  if (kind === "teardown") {
    const row = teardowns.find((entry) => entry.id === idea.source.ref);
    return row ? `\u62C6\u89E3\uFF1A${row.title.slice(0, 10)}` : "\u62C6\u89E3\uFF08\u5DF2\u5220\u9664\uFF09";
  }
  if (kind === "discovery") {
    const row = discoveries.find((entry) => entry.id === idea.source.ref);
    return row ? `\u53D1\u73B0\uFF1A${row.title.slice(0, 10)}` : "\u53D1\u73B0\uFF08\u5DF2\u5220\u9664\uFF09";
  }
  if (kind === "material") return "\u53D6\u6750";
  if (kind === "comment") return "\u8BC4\u8BBA";
  return kind;
}
function IdeasPage({ state, reload, toast, onDraft }) {
  const accountId = state?.activeAccountId ?? null;
  const [items, setItems] = (0, import_react6.useState)([]);
  const [personas, setPersonas] = (0, import_react6.useState)([]);
  const [teardowns, setTeardowns] = (0, import_react6.useState)([]);
  const [discoveries, setDiscoveries] = (0, import_react6.useState)([]);
  const [status, setStatus] = (0, import_react6.useState)("");
  const [personaId, setPersonaId] = (0, import_react6.useState)("");
  const [search, setSearch] = (0, import_react6.useState)("");
  const [selected, setSelected] = (0, import_react6.useState)([]);
  const [editing, setEditing] = (0, import_react6.useState)(null);
  const [loading, setLoading] = (0, import_react6.useState)(true);
  const load = (0, import_react6.useCallback)(async () => {
    if (!accountId) return;
    setLoading(true);
    const [list, audience, tears, leads] = await Promise.all([
      get("/ideas", { accountId, status, personaId, search }),
      get("/assets/persona", { accountId }),
      get("/teardowns", { accountId }),
      get("/discoveries", { accountId })
    ]);
    if (list?.ok) setItems(list.items);
    if (audience?.ok) setPersonas(audience.items);
    if (tears?.ok) setTeardowns(tears.items);
    if (leads?.ok) setDiscoveries(leads.items);
    setLoading(false);
  }, [accountId, status, personaId, search]);
  (0, import_react6.useEffect)(() => {
    load();
  }, [load]);
  const toggle = (id, on) => setSelected((current) => on ? [...current, id] : current.filter((entry) => entry !== id));
  const allOn = items.length > 0 && selected.length === items.length;
  const bulk = (0, import_react6.useCallback)(async (action, extra) => {
    const answer = await post("/ideas/bulk", { accountId, action, ids: selected, ...extra });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u64CD\u4F5C\u5931\u8D25"]).join("\uFF1B"), true);
    setSelected([]);
    toast(action === "delete" ? `\u5DF2\u5220\u9664 ${answer.removed?.length ?? 0} \u6761` : "\u5DF2\u66F4\u65B0");
    await load();
    await reload();
  }, [accountId, load, reload, selected, toast]);
  const makeDraft = (0, import_react6.useCallback)(async (idea) => {
    const answer = await post("/drafts", { accountId, ideaId: idea.id });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u5EFA\u5DE5\u5355\u5931\u8D25"])[0], true);
    toast(answer.existing ? `\u9009\u9898 #${idea.no} \u5DF2\u7ECF\u6709\u5DE5\u5355\u4E86` : `\u5DF2\u4E3A #${idea.no} \u5EFA\u597D\u5DE5\u5355`);
    await load();
    await reload();
    onDraft?.();
  }, [accountId, load, onDraft, reload, toast]);
  const removeOne = (0, import_react6.useCallback)(async (idea) => {
    const answer = await del(`/ideas/${idea.id}?accountId=${accountId}`);
    if (!answer?.ok) return toast("\u5220\u9664\u5931\u8D25", true);
    toast(`\u5DF2\u5220\u9664 #${idea.no}`);
    await load();
    await reload();
  }, [accountId, load, reload, toast]);
  if (!accountId) return null;
  return (0, import_react6.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react6.createElement)(
      "div",
      { className: "ms-row", style: { marginBottom: 8, flexWrap: "wrap" } },
      (0, import_react6.createElement)(Segmented, {
        value: status,
        onChange: setStatus,
        options: [{ value: "", label: "\u5168\u90E8" }, ...STATUS2]
      }),
      (0, import_react6.createElement)("div", { style: { width: 150 } }, (0, import_react6.createElement)(Select, {
        value: personaId,
        onChange: setPersonaId,
        placeholder: "\u5168\u90E8\u53D7\u4F17",
        options: personas.map((persona) => ({ value: persona.id, label: persona.name }))
      })),
      (0, import_react6.createElement)(
        "div",
        { style: { flex: 1, minWidth: 160 } },
        (0, import_react6.createElement)(TextInput, { value: search, onChange: setSearch, placeholder: "\u641C\u7D22\u4EBA\u7FA4 / \u95EE\u9898 / \u89D2\u5EA6" })
      ),
      (0, import_react6.createElement)("Button", { variant: "primary", onClick: () => setEditing({ mode: "create" }) }, "\uFF0B \u65B0\u9009\u9898")
    ),
    selected.length > 0 ? (0, import_react6.createElement)(
      "div",
      { className: "ms-row", style: { marginBottom: 8, padding: "6px 10px", borderRadius: 9, background: "var(--dsw-alias-bg-subtle, rgba(127,127,127,.1))" } },
      (0, import_react6.createElement)("span", null, `\u5DF2\u9009 ${selected.length} \u6761`),
      (0, import_react6.createElement)("span", { className: "ms-spacer" }),
      (0, import_react6.createElement)(Button, { small: true, onClick: () => bulk("status", { status: "writing" }) }, "\u6807\u4E3A\u5728\u5199"),
      (0, import_react6.createElement)(Button, { small: true, variant: "danger", onClick: () => bulk("delete") }, "\u6279\u91CF\u5220\u9664"),
      (0, import_react6.createElement)(Button, { small: true, onClick: () => setSelected([]) }, "\u53D6\u6D88\u9009\u62E9")
    ) : null,
    (0, import_react6.createElement)(
      Card,
      null,
      loading ? (0, import_react6.createElement)(Empty, null, "\u8F7D\u5165\u4E2D\u2026") : items.length === 0 ? (0, import_react6.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u9009\u9898\u3002\u4ECE\u4E00\u4E2A\u62C6\u89E3\u751F\u6210\uFF0C\u6216\u8005\u76F4\u63A5\u65B0\u5EFA\u4E00\u6761\u3002") : (0, import_react6.createElement)(
        "table",
        { className: "ms-table" },
        (0, import_react6.createElement)("thead", null, (0, import_react6.createElement)(
          "tr",
          null,
          (0, import_react6.createElement)("th", { style: { width: 30 } }, (0, import_react6.createElement)("input", {
            type: "checkbox",
            checked: allOn,
            onChange: (event) => setSelected(event.target.checked ? items.map((item) => item.id) : [])
          })),
          (0, import_react6.createElement)("th", { style: { width: 52 } }, "\u7F16\u53F7"),
          (0, import_react6.createElement)("th", { style: { width: 44 } }, "\u4F18\u5148"),
          (0, import_react6.createElement)("th", { style: { width: 100 } }, "\u53D7\u4F17"),
          (0, import_react6.createElement)("th", null, "\u4EBA\u7FA4"),
          (0, import_react6.createElement)("th", null, "\u95EE\u9898"),
          (0, import_react6.createElement)("th", { style: { width: 130 } }, "\u89D2\u5EA6"),
          (0, import_react6.createElement)("th", { style: { width: 120 } }, "\u6765\u6E90"),
          (0, import_react6.createElement)("th", { style: { width: 62 } }, "\u72B6\u6001"),
          (0, import_react6.createElement)("th", { style: { width: 120 } }, "")
        )),
        (0, import_react6.createElement)("tbody", null, items.map((idea) => (0, import_react6.createElement)(
          "tr",
          { key: idea.id },
          (0, import_react6.createElement)("td", null, (0, import_react6.createElement)("input", {
            type: "checkbox",
            checked: selected.includes(idea.id),
            onChange: (event) => toggle(idea.id, event.target.checked)
          })),
          (0, import_react6.createElement)("td", { className: "ms-cellnum" }, `#${idea.no}`),
          (0, import_react6.createElement)("td", null, idea.priority ? (0, import_react6.createElement)(Pill, { tone: "warn" }, `${idea.priority > 0 ? "+" : ""}${idea.priority}`) : (0, import_react6.createElement)("span", { className: "ms-muted" }, "\u2014")),
          (0, import_react6.createElement)("td", null, idea.personaName || (0, import_react6.createElement)("span", { className: "ms-muted" }, "\u2014")),
          (0, import_react6.createElement)("td", null, idea.audience),
          (0, import_react6.createElement)("td", null, idea.problem),
          (0, import_react6.createElement)("td", { className: "ms-muted" }, idea.angle || "\u2014"),
          (0, import_react6.createElement)("td", null, idea.dangling ? (0, import_react6.createElement)(Pill, { tone: "bad" }, sourceLabel(idea, teardowns, discoveries)) : (0, import_react6.createElement)("span", { className: "ms-muted" }, sourceLabel(idea, teardowns, discoveries))),
          (0, import_react6.createElement)("td", null, (0, import_react6.createElement)(Pill, { tone: STATUS_TONE[idea.status] }, STATUS2.find((entry) => entry.value === idea.status)?.label ?? idea.status)),
          (0, import_react6.createElement)("td", null, (0, import_react6.createElement)(
            "div",
            { className: "ms-actions" },
            (0, import_react6.createElement)(Button, { small: true, onClick: () => setEditing({ mode: "edit", idea }) }, "\u6539"),
            (0, import_react6.createElement)(Button, { small: true, onClick: () => makeDraft(idea) }, "\u2192 \u5DE5\u5355"),
            (0, import_react6.createElement)(Button, { small: true, variant: "danger", onClick: () => removeOne(idea) }, "\u5220")
          ))
        )))
      )
    ),
    editing ? (0, import_react6.createElement)(IdeaDialog, {
      accountId,
      idea: editing.idea,
      personas,
      onClose: () => setEditing(null),
      onSaved: async () => {
        setEditing(null);
        toast("\u5DF2\u4FDD\u5B58");
        await load();
        await reload();
      }
    }) : null
  );
}
function IdeaDialog({ accountId, idea, personas, onClose, onSaved }) {
  const [form, setForm] = (0, import_react6.useState)(() => ({
    personaId: idea?.personaId ?? "",
    audience: idea?.audience ?? "",
    problem: idea?.problem ?? "",
    angle: idea?.angle ?? "",
    angleType: "scene",
    status: idea?.status ?? "todo"
  }));
  const [errors, setErrors] = (0, import_react6.useState)({});
  const set = (key2) => (value) => setForm((current) => ({ ...current, [key2]: value }));
  const submit = async () => {
    const payload = {
      accountId,
      personaId: form.personaId,
      audience: form.audience,
      problem: form.problem,
      angle: form.angle,
      status: form.status
    };
    const answer = idea ? await patch(`/ideas/${idea.id}`, payload) : await post("/ideas", payload);
    if (!answer?.ok) {
      if (answer?.fields) setErrors(answer.fields);
      else setErrors({});
      return;
    }
    await onSaved();
  };
  return (0, import_react6.createElement)(
    Dialog,
    {
      title: idea ? `\u7F16\u8F91\u9009\u9898 #${idea.no}` : "\u65B0\u5EFA\u9009\u9898",
      onClose,
      footer: [(0, import_react6.createElement)(Button, { key: "c", onClick: onClose }, "\u53D6\u6D88"), (0, import_react6.createElement)(Button, { key: "s", variant: "primary", onClick: submit }, "\u4FDD\u5B58")]
    },
    (0, import_react6.createElement)(
      Field,
      { label: "\u53D7\u4F17\uFF08\u5FC5\u9009\uFF09", error: errors.persona },
      (0, import_react6.createElement)(Select, {
        value: form.personaId,
        onChange: set("personaId"),
        placeholder: "\uFF08\u9009\u4E00\u4E2A\uFF09",
        options: personas.map((persona) => ({ value: persona.id, label: `${persona.name} \u2014 ${persona.role}` }))
      })
    ),
    (0, import_react6.createElement)(
      Field,
      { label: "\u4EBA\u7FA4\u63CF\u8FF0\uFF08\u8C01 + \u4EC0\u4E48\u5904\u5883\uFF09", error: errors.audience },
      (0, import_react6.createElement)(TextInput, { value: form.audience, onChange: set("audience"), invalid: !!errors.audience, placeholder: "\u6BCF\u5468\u4E00\u65E9\u4E0A\u8981\u4EA4\u62A5\u8868\u7684\u884C\u653F" })
    ),
    (0, import_react6.createElement)(
      Field,
      { label: "\u95EE\u9898\uFF08\u4E00\u4EF6\u5177\u4F53\u7684\u4E8B\uFF09", error: errors.problem },
      (0, import_react6.createElement)(TextInput, { value: form.problem, onChange: set("problem"), invalid: !!errors.problem, placeholder: "\u4E09\u4E2A\u540E\u53F0\u7684\u6570\u636E\u8981\u4E00\u6761\u6761\u7C98\u8FDB\u8868\u91CC" })
    ),
    (0, import_react6.createElement)(
      Field,
      { label: "\u5207\u5165\u89D2\u5EA6", error: errors.angle },
      (0, import_react6.createElement)(TextInput, { value: form.angle, onChange: set("angle"), invalid: !!errors.angle, placeholder: "\u624B\u505A\u4E00\u904D vs \u811A\u672C\u8DD1\u4E00\u904D" })
    ),
    idea ? (0, import_react6.createElement)(Field, { label: "\u72B6\u6001" }, (0, import_react6.createElement)(Segmented, { value: form.status, options: STATUS2, onChange: set("status") })) : null
  );
}

// client/pages/drafts.js
var import_react7 = require("react");
var COLUMNS = [
  { id: "idea", label: "\u7075\u611F" },
  { id: "outline", label: "\u5927\u7EB2" },
  { id: "draft", label: "\u8349\u7A3F" },
  { id: "ready", label: "\u5F85\u53D1" },
  { id: "published", label: "\u5DF2\u53D1" }
];
var STATE_LABEL = Object.fromEntries(COLUMNS.map((column) => [column.id, column.label]));
var ATTENTION = { situation: "\u5904\u5883\u8BA4\u9886", gap: "\u7F3A\u53E3\u7275\u5F15", verdict: "\u5224\u65AD\u5F85\u9A8C" };
function DraftsPage({ state, reload, toast }) {
  const accountId = state?.activeAccountId ?? null;
  const [items, setItems] = (0, import_react7.useState)([]);
  const [hooks, setHooks] = (0, import_react7.useState)([]);
  const [desk, setDesk] = (0, import_react7.useState)(null);
  const [openId, setOpenId] = (0, import_react7.useState)(null);
  const [loading, setLoading] = (0, import_react7.useState)(true);
  const load = (0, import_react7.useCallback)(async () => {
    if (!accountId) return;
    setLoading(true);
    const [list, hookList, deskStatus] = await Promise.all([
      get("/drafts", { accountId }),
      get("/assets/hook", { accountId }),
      get("/drafts/desk")
    ]);
    if (list?.ok) setItems(list.items);
    if (hookList?.ok) setHooks(hookList.items);
    if (deskStatus?.ok) setDesk(deskStatus);
    setLoading(false);
  }, [accountId]);
  (0, import_react7.useEffect)(() => {
    load();
  }, [load]);
  const current = items.find((item) => item.id === openId) ?? null;
  if (!accountId) return null;
  return (0, import_react7.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react7.createElement)(
      "div",
      { className: "ms-row", style: { marginBottom: 8 } },
      desk ? (0, import_react7.createElement)(
        "span",
        { className: "ms-muted" },
        desk.installed ? `\u81EA\u5A92\u4F53\u5DE5\u4F5C\u53F0\u5DF2\u5C31\u7EEA\uFF08${desk.items ?? 0} \u5F20\u7075\u611F\u5361\uFF09\u2014\u2014 \u6D3E\u5DE5\u540E\u53BB\u90A3\u8FB9\u751F\u6210\uFF0C\u56DE\u6765\u70B9\u56DE\u6536` : `\u81EA\u5A92\u4F53\u5DE5\u4F5C\u53F0\uFF1A${desk.reason ?? "\u672A\u5C31\u7EEA"}`
      ) : (0, import_react7.createElement)("span", { className: "ms-muted" }, "\u6B63\u5728\u68C0\u67E5\u81EA\u5A92\u4F53\u5DE5\u4F5C\u53F0\u2026"),
      (0, import_react7.createElement)("span", { className: "ms-spacer" }),
      (0, import_react7.createElement)(Button, { small: true, onClick: load }, "\u5237\u65B0")
    ),
    loading ? (0, import_react7.createElement)(Card, null, (0, import_react7.createElement)(Empty, null, "\u8F7D\u5165\u4E2D\u2026")) : (0, import_react7.createElement)(
      "div",
      { style: { display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 10 } },
      COLUMNS.map((column) => {
        const rows = items.filter((item) => item.status === column.id);
        return (0, import_react7.createElement)(
          "div",
          {
            key: column.id,
            style: { background: "var(--dsw-alias-bg-subtle, rgba(127,127,127,.08))", borderRadius: 12, padding: 8, minHeight: 180 }
          },
          (0, import_react7.createElement)(
            "div",
            { className: "ms-row", style: { marginBottom: 8 } },
            (0, import_react7.createElement)("b", { style: { fontSize: 12 } }, column.label),
            (0, import_react7.createElement)("span", { className: "ms-spacer" }),
            (0, import_react7.createElement)("span", { className: "ms-muted" }, String(rows.length))
          ),
          rows.length === 0 ? (0, import_react7.createElement)("div", { className: "ms-muted", style: { fontSize: 12, padding: 4 } }, "\u7A7A") : rows.map((item) => (0, import_react7.createElement)(
            "div",
            {
              key: item.id,
              onClick: () => setOpenId(item.id),
              style: {
                background: "var(--dsw-alias-bg-base, transparent)",
                border: "1px solid var(--dsw-alias-border-subtle, #e6e6ec)",
                borderRadius: 9,
                padding: 8,
                marginBottom: 6,
                cursor: "pointer",
                fontSize: 12
              }
            },
            (0, import_react7.createElement)("div", { style: { fontWeight: 600, marginBottom: 3 } }, item.title || "\uFF08\u65E0\u6807\u9898\uFF09"),
            (0, import_react7.createElement)(
              "div",
              { className: "ms-muted" },
              `#${item.idea?.no ?? "?"} \xB7 ${item.hooks.length ? `${item.hooks.length} \u4E2A\u94A9\u5B50` : "\u7F3A\u94A9\u5B50"}${item.deskId ? " \xB7 \u5DF2\u6D3E\u5DE5" : ""}`
            )
          ))
        );
      })
    ),
    current ? (0, import_react7.createElement)(DraftDialog, {
      accountId,
      draft: current,
      hooks,
      desk,
      onClose: () => setOpenId(null),
      onChanged: async () => {
        await load();
        await reload();
      },
      toast
    }) : null
  );
}
function DraftDialog({ accountId, draft, hooks, desk, onClose, onChanged, toast }) {
  const [title, setTitle] = (0, import_react7.useState)(draft.title);
  const [body, setBody] = (0, import_react7.useState)(draft.body ?? "");
  const [plan, setPlan] = (0, import_react7.useState)(null);
  const [busy, setBusy] = (0, import_react7.useState)(false);
  const save = async () => {
    const answer = await patch(`/drafts/${draft.id}`, { accountId, title, body });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u4FDD\u5B58\u5931\u8D25"])[0], true);
    toast("\u5DF2\u4FDD\u5B58");
    await onChanged();
  };
  const addHook = async (hookId) => {
    if (!hookId) return;
    const answer = await patch(`/drafts/${draft.id}`, { accountId, addHookId: hookId });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u52A0\u94A9\u5B50\u5931\u8D25"])[0], true);
    await onChanged();
  };
  const removeHook = async (hookId) => {
    const answer = await patch(`/drafts/${draft.id}`, { accountId, removeHookId: hookId });
    if (!answer?.ok) return toast("\u79FB\u9664\u5931\u8D25", true);
    await onChanged();
  };
  const advance = async () => {
    if (!draft.nextState) return toast("\u5DF2\u7ECF\u662F\u6700\u540E\u4E00\u4E2A\u72B6\u6001");
    const answer = await post(`/drafts/${draft.id}/advance`, { accountId, to: draft.nextState });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u63A8\u8FDB\u5931\u8D25"])[0], true);
    toast(`\u5DF2\u63A8\u8FDB\u5230\u300C${STATE_LABEL[draft.nextState]}\u300D`);
    await onChanged();
  };
  const prepareDispatch = async () => {
    setBusy(true);
    const answer = await post(`/drafts/${draft.id}/dispatch`, { accountId });
    setBusy(false);
    if (!answer?.ok) return toast((answer?.errors ?? ["\u65E0\u6CD5\u6D3E\u5DE5"])[0], true);
    setPlan(answer);
  };
  const collect = async () => {
    setBusy(true);
    const answer = await post(`/drafts/${draft.id}/collect`, { accountId });
    setBusy(false);
    if (!answer?.ok) return toast((answer?.errors ?? ["\u56DE\u6536\u5931\u8D25"])[0], true);
    toast("\u5DF2\u56DE\u6536\u4EA7\u7269");
    setPlan(null);
    await onChanged();
  };
  const remove = async () => {
    const answer = await del(`/drafts/${draft.id}?accountId=${accountId}`);
    if (!answer?.ok) return toast("\u5220\u9664\u5931\u8D25", true);
    toast("\u5DF2\u5220\u9664\uFF0C\u9009\u9898\u56DE\u5230\u5F85\u5199");
    onClose();
    await onChanged();
  };
  return (0, import_react7.createElement)(
    Dialog,
    {
      title: `\u5DE5\u5355\uFF1A${draft.title || "\uFF08\u65E0\u6807\u9898\uFF09"}`,
      onClose,
      footer: [
        (0, import_react7.createElement)(Button, { key: "d", variant: "danger", onClick: remove }, "\u5220\u9664"),
        (0, import_react7.createElement)(Button, { key: "c", onClick: onClose }, "\u5173\u95ED"),
        (0, import_react7.createElement)(Button, { key: "s", variant: "primary", onClick: save }, "\u4FDD\u5B58")
      ]
    },
    (0, import_react7.createElement)(Field, { label: "\u6807\u9898" }, (0, import_react7.createElement)(TextInput, { value: title, onChange: setTitle })),
    (0, import_react7.createElement)(
      "div",
      { className: "ms-muted", style: { fontSize: 12, marginBottom: 8 } },
      `\u6765\u6E90\u9009\u9898 #${draft.idea?.no ?? "?"} \xB7 \u5F53\u524D\u72B6\u6001\u300C${STATE_LABEL[draft.status]}\u300D`
    ),
    (0, import_react7.createElement)(
      Field,
      { label: `\u94A9\u5B50\uFF08${draft.hooks.length}\uFF09`, hint: "\u6CA1\u6709\u94A9\u5B50\u4E0D\u80FD\u6D3E\u5DE5\uFF0C\u4E5F\u4E0D\u80FD\u5230\u5F85\u53D1" },
      (0, import_react7.createElement)(
        "div",
        { className: "ms-stack" },
        draft.hooks.length === 0 ? (0, import_react7.createElement)("div", { className: "ms-muted", style: { fontSize: 12 } }, "\u8FD8\u6CA1\u6709\u94A9\u5B50") : draft.hooks.map((hook) => (0, import_react7.createElement)(
          "div",
          { key: hook.id, className: "ms-row", style: { padding: "4px 0", borderBottom: "1px solid var(--dsw-alias-border-subtle, #e6e6ec)" } },
          (0, import_react7.createElement)(
            "div",
            { style: { flex: 1 } },
            (0, import_react7.createElement)("div", null, hook.text),
            (0, import_react7.createElement)("div", { className: "ms-muted" }, `${hook.text.length} \u5B57 \xB7 ${ATTENTION[hook.attention] ?? ""}${hook.supports ? ` \xB7 ${hook.supports}` : ""}`)
          ),
          (0, import_react7.createElement)(Button, { small: true, variant: "danger", onClick: () => removeHook(hook.id) }, "\u79FB\u9664")
        )),
        (0, import_react7.createElement)("div", { style: { width: 260 } }, (0, import_react7.createElement)(Select, {
          value: "",
          onChange: addHook,
          placeholder: "\u4ECE\u94A9\u5B50\u5E93\u6311\u4E00\u6761\u2026",
          options: hooks.filter((hook) => !draft.hooks.some((each) => each.id === hook.id)).map((hook) => ({ value: hook.id, label: hook.text.slice(0, 22) }))
        }))
      )
    ),
    (0, import_react7.createElement)(
      Field,
      { label: "\u6B63\u6587\uFF08\u56DE\u6536\u540E\u81EA\u52A8\u586B\u5165\uFF0C\u4E5F\u53EF\u4EE5\u624B\u5199\uFF09" },
      (0, import_react7.createElement)("textarea", {
        className: "ms-textarea",
        style: { minHeight: 120 },
        value: body,
        onChange: (event) => setBody(event.target.value)
      })
    ),
    (0, import_react7.createElement)(
      Card,
      { title: "\u4EA4\u7A3F\u7ED9\u81EA\u5A92\u4F53\u5DE5\u4F5C\u53F0" },
      desk?.installed ? (0, import_react7.createElement)("div", { className: "ms-muted", style: { fontSize: 12 } }, "\u5DE5\u4F5C\u53F0\u5DF2\u5C31\u7EEA\u3002\u6D3E\u5DE5\u4F1A\u751F\u6210\u4E00\u4EFD\u300C\u5199\u4F5C\u5305\u300D\uFF0C\u5E26\u56DE\u94FE\u6807\u7B7E\u3002") : (0, import_react7.createElement)("div", { className: "ms-muted", style: { fontSize: 12 } }, desk?.reason ?? "\u6B63\u5728\u68C0\u67E5\u2026"),
      (0, import_react7.createElement)(
        "div",
        { className: "ms-row", style: { marginTop: 8 } },
        (0, import_react7.createElement)(Button, { onClick: prepareDispatch, disabled: busy }, busy ? "\u5904\u7406\u4E2D\u2026" : "\u51C6\u5907\u5199\u4F5C\u5305"),
        (0, import_react7.createElement)(Button, { onClick: collect, disabled: busy }, "\u56DE\u6536\u4EA7\u7269")
      ),
      plan ? (0, import_react7.createElement)(
        "div",
        { style: { marginTop: 10 } },
        (0, import_react7.createElement)(
          "div",
          { className: "ms-muted", style: { fontSize: 12, marginBottom: 4 } },
          `\u628A\u4E0B\u9762\u8FD9\u4EFD\u5185\u5BB9\u4EA4\u5230\u5DE5\u4F5C\u53F0\uFF08\u5E26\u6807\u7B7E ${plan.link}\uFF09\uFF1A`
        ),
        (0, import_react7.createElement)("pre", {
          style: {
            whiteSpace: "pre-wrap",
            fontSize: 12,
            background: "var(--dsw-alias-bg-subtle, rgba(127,127,127,.08))",
            padding: 10,
            borderRadius: 8,
            maxHeight: 220,
            overflow: "auto"
          }
        }, JSON.stringify(plan.request, null, 2))
      ) : null
    ),
    (0, import_react7.createElement)(
      "div",
      { className: "ms-row", style: { marginTop: 10 } },
      (0, import_react7.createElement)(
        Button,
        { variant: "primary", onClick: advance, disabled: !draft.nextState },
        draft.nextState ? `\u63A8\u8FDB\u5230\u300C${STATE_LABEL[draft.nextState]}\u300D` : "\u5DF2\u662F\u6700\u540E\u4E00\u4E2A\u72B6\u6001"
      )
    )
  );
}

// client/pages/calendar.js
var import_react8 = require("react");
var DAY_NAMES = ["\u4E00", "\u4E8C", "\u4E09", "\u56DB", "\u4E94", "\u516D", "\u65E5"];
function mondayOf(date) {
  const value = new Date(date);
  const weekday = (value.getDay() + 6) % 7;
  value.setDate(value.getDate() - weekday);
  return key(value);
}
function key(date) {
  const value = new Date(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}
function shiftDay(day, delta) {
  const value = /* @__PURE__ */ new Date(`${day}T00:00:00`);
  value.setDate(value.getDate() + delta);
  return key(value);
}
function CalendarPage({ state, reload, toast, onOpenReview }) {
  const accountId = state?.activeAccountId ?? null;
  const [startDay, setStartDay] = (0, import_react8.useState)(() => mondayOf(/* @__PURE__ */ new Date()));
  const [week, setWeek] = (0, import_react8.useState)(null);
  const [loading, setLoading] = (0, import_react8.useState)(true);
  const load = (0, import_react8.useCallback)(async () => {
    if (!accountId) return;
    setLoading(true);
    const answer = await get("/publishes/week", { accountId, startDay });
    if (answer?.ok) setWeek(answer);
    else if (answer?.errors) toast(answer.errors[0], true);
    setLoading(false);
  }, [accountId, startDay, toast]);
  (0, import_react8.useEffect)(() => {
    load();
  }, [load]);
  const schedule = (0, import_react8.useCallback)(async (draftId, day) => {
    const answer = await post("/publishes/schedule", { accountId, draftId, day });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u6392\u671F\u5931\u8D25"])[0], true);
    toast(`\u5DF2\u6392\u5230 ${day}`);
    await load();
    await reload();
  }, [accountId, load, reload, toast]);
  if (!accountId) return null;
  return (0, import_react8.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react8.createElement)(
      "div",
      { className: "ms-row", style: { marginBottom: 10 } },
      (0, import_react8.createElement)(Button, { small: true, onClick: () => setStartDay(shiftDay(startDay, -7)) }, "\u2190 \u4E0A\u5468"),
      (0, import_react8.createElement)("b", null, `${startDay} ~ ${shiftDay(startDay, 6)}`),
      (0, import_react8.createElement)(Button, { small: true, onClick: () => setStartDay(shiftDay(startDay, 7)) }, "\u4E0B\u5468 \u2192"),
      (0, import_react8.createElement)(Button, { small: true, onClick: () => setStartDay(mondayOf(/* @__PURE__ */ new Date())) }, "\u672C\u5468"),
      (0, import_react8.createElement)("span", { className: "ms-spacer" }),
      week ? (0, import_react8.createElement)("span", { className: "ms-muted" }, `\u5F85\u6392 ${week.ready.length} \u6761`) : null
    ),
    loading || !week ? (0, import_react8.createElement)(Card, null, (0, import_react8.createElement)(Empty, null, "\u8F7D\u5165\u4E2D\u2026")) : (0, import_react8.createElement)(
      "div",
      { style: { display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 8 } },
      week.days.map((day, index) => {
        const rows = week.byDay[day] ?? [];
        const isToday = day === key(/* @__PURE__ */ new Date());
        return (0, import_react8.createElement)(
          "div",
          {
            key: day,
            style: {
              border: `1px solid ${isToday ? "var(--dsw-alias-accent-primary, #0a84ff)" : "var(--dsw-alias-border-subtle, #e6e6ec)"}`,
              borderRadius: 10,
              padding: 8,
              minHeight: 120
            }
          },
          (0, import_react8.createElement)(
            "div",
            { className: "ms-muted", style: { fontSize: 11, marginBottom: 6, display: "flex", justifyContent: "space-between" } },
            (0, import_react8.createElement)("span", null, `\u5468${DAY_NAMES[index]}`),
            (0, import_react8.createElement)("span", null, day.slice(5))
          ),
          rows.length === 0 ? (0, import_react8.createElement)("div", { className: "ms-muted", style: { fontSize: 11 } }, "\u2014") : rows.map((row) => (0, import_react8.createElement)(
            "div",
            {
              key: row.id,
              onClick: () => onOpenReview?.(row.id),
              style: {
                background: row.publishedAt ? "var(--dsw-alias-bg-subtle, rgba(127,127,127,.12))" : "var(--dsw-alias-bg-base, transparent)",
                border: "1px solid var(--dsw-alias-border-subtle, #e6e6ec)",
                borderRadius: 7,
                padding: 5,
                marginBottom: 4,
                fontSize: 11,
                cursor: "pointer"
              }
            },
            (0, import_react8.createElement)("div", null, row.publishedAt ? "\u2713 " : "", (row.draftTitle ?? "\uFF08\u8349\u7A3F\uFF09").slice(0, 14)),
            row.funnel ? (0, import_react8.createElement)("div", { className: "ms-muted" }, `\u70B9\u51FB ${(row.funnel.ctr * 100).toFixed(1)}%`) : null
          ))
        );
      })
    ),
    week && week.ready.length > 0 ? (0, import_react8.createElement)(
      Card,
      { title: `\u5F85\u6392\uFF08${week.ready.length}\uFF09\u2014 \u70B9\u4E00\u6761\u6311\u65E5\u671F` },
      (0, import_react8.createElement)("div", { className: "ms-stack" }, week.ready.map((draft) => (0, import_react8.createElement)(
        "div",
        { key: draft.id, className: "ms-row" },
        (0, import_react8.createElement)("span", { style: { flex: 1 } }, draft.title),
        week.days.slice(0, 7).map((day, index) => (0, import_react8.createElement)(Button, {
          key: day,
          small: true,
          onClick: () => schedule(draft.id, day)
        }, `\u5468${DAY_NAMES[index]}`))
      )))
    ) : null
  );
}

// client/pages/review.js
var import_react9 = require("react");
var STEPS = [
  ["title", "\u6807\u9898"],
  ["cover", "\u5C01\u9762"],
  ["body", "\u6B63\u6587"],
  ["tags", "\u6807\u7B7E\u4E0E\u8BDD\u9898"],
  ["timing", "\u9996\u53D1\u65F6\u6BB5"],
  ["after", "\u53D1\u5E03\u540E"]
];
var EFFECTS = [
  { value: "pool", label: "\u4EBA\u7FA4\u5339\u914D" },
  { value: "click", label: "\u70B9\u51FB" },
  { value: "completion", label: "\u5B8C\u8BFB" },
  { value: "boost", label: "\u52A0\u63A8" }
];
var METRICS = [
  ["exposure", "\u66DD\u5149"],
  ["clicks", "\u70B9\u51FB"],
  ["completions", "\u5B8C\u8BFB"],
  ["interactions", "\u4E92\u52A8"]
];
function ReviewPage({ state, reload, toast, focus }) {
  const accountId = state?.activeAccountId ?? null;
  const [items, setItems] = (0, import_react9.useState)([]);
  const [drafts, setDrafts] = (0, import_react9.useState)([]);
  const [currentId, setCurrentId] = (0, import_react9.useState)(null);
  const [gate, setGate] = (0, import_react9.useState)(null);
  const [diagnosis, setDiagnosis] = (0, import_react9.useState)(null);
  const [attribution, setAttribution] = (0, import_react9.useState)(null);
  const [loading, setLoading] = (0, import_react9.useState)(true);
  const [metricsOpen, setMetricsOpen] = (0, import_react9.useState)(null);
  const load = (0, import_react9.useCallback)(async () => {
    if (!accountId) return;
    setLoading(true);
    const [list, draftList] = await Promise.all([
      get("/publishes", { accountId }),
      get("/drafts", { accountId })
    ]);
    if (list?.ok) {
      setItems(list.items);
      setCurrentId((current2) => {
        if (current2 && list.items.some((row) => row.id === current2)) return current2;
        if (focus && list.items.some((row) => row.id === focus)) return focus;
        return list.items[0]?.id ?? null;
      });
      if (focus) {
        const target = list.items.find((row) => row.id === focus);
        if (target) {
          const check = await post(`/publishes/${target.id}/check`, { accountId });
          setGate(check);
        }
      }
    }
    if (draftList?.ok) setDrafts(draftList.items);
    setLoading(false);
  }, [accountId, focus]);
  (0, import_react9.useEffect)(() => {
    load();
  }, [load]);
  const current = (0, import_react9.useMemo)(() => items.find((row) => row.id === currentId) ?? null, [items, currentId]);
  const draft = (0, import_react9.useMemo)(
    () => current ? drafts.find((row) => row.id === current.draftId) ?? null : null,
    [current, drafts]
  );
  (0, import_react9.useEffect)(() => {
    if (!current || !accountId) {
      setDiagnosis(null);
      setAttribution(null);
      return;
    }
    let live = true;
    Promise.all([
      get(`/attributions/diagnose/${current.id}`, { accountId }),
      get(`/attributions/of/${current.id}`, { accountId })
    ]).then(([diag, attr]) => {
      if (!live) return;
      setDiagnosis(diag?.ok ? diag : null);
      setAttribution(attr?.ok ? attr.item : null);
    });
    return () => {
      live = false;
    };
  }, [accountId, current?.id, current?.day24, current?.firstHour]);
  const titleOf = (row) => drafts.find((entry) => entry.id === row.draftId)?.title ?? "\uFF08\u8349\u7A3F\u5DF2\u5220\uFF09";
  const runCheck = (0, import_react9.useCallback)(async () => {
    if (!current) return;
    const answer = await post(`/publishes/${current.id}/check`, { accountId });
    setGate(answer);
    if (answer?.ok) toast("\u53D1\u5E03\u524D\u68C0\u67E5\u901A\u8FC7");
    else toast("\u68C0\u67E5\u6CA1\u901A\u8FC7\uFF0C\u89C1\u4E0B\u9762\u5217\u51FA\u7684\u8BCD", true);
  }, [accountId, current, toast]);
  const savePlan = (0, import_react9.useCallback)(async (plan) => {
    if (!current) return;
    const answer = await patch(`/publishes/${current.id}`, { accountId, ...plan });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u4FDD\u5B58\u5931\u8D25"])[0], true);
    toast("\u5DF2\u4FDD\u5B58");
    await load();
  }, [accountId, current, load, toast]);
  const publish = (0, import_react9.useCallback)(async () => {
    if (!current) return;
    const answer = await post(`/publishes/${current.id}/go`, { accountId, url: current.url });
    if (!answer?.ok) {
      setGate(answer);
      return toast((answer?.errors ?? ["\u53D1\u5E03\u5931\u8D25"])[0], true);
    }
    toast("\u5DF2\u767B\u8BB0\u53D1\u5E03");
    await load();
    await reload();
  }, [accountId, current, load, reload, toast]);
  const remove = (0, import_react9.useCallback)(async () => {
    if (!current) return;
    const answer = await del(`/publishes/${current.id}?accountId=${accountId}`);
    if (!answer?.ok) return toast("\u5220\u9664\u5931\u8D25", true);
    toast("\u5DF2\u5220\u9664");
    setCurrentId(null);
    await load();
    await reload();
  }, [accountId, current, load, reload, toast]);
  if (!accountId) return null;
  if (!loading && items.length === 0) {
    return (0, import_react9.createElement)("div", { className: "ms-page" }, (0, import_react9.createElement)(
      Card,
      null,
      (0, import_react9.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u53D1\u5E03\u8BB0\u5F55\u3002\u5DE5\u5355\u63A8\u8FDB\u5230\u300C\u5F85\u53D1\u300D\u540E\uFF0C\u5728\u300C\u6392\u4EA7\u300D\u91CC\u6311\u4E00\u5929\u3002")
    ));
  }
  const funnel = current?.funnel;
  return (0, import_react9.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react9.createElement)(
      "div",
      { className: "ms-row", style: { marginBottom: 10 } },
      (0, import_react9.createElement)("div", { style: { minWidth: 260 } }, (0, import_react9.createElement)(Select, {
        value: currentId ?? "",
        onChange: (id) => {
          setCurrentId(id);
          setGate(null);
        },
        options: items.map((row) => ({ value: row.id, label: titleOf(row).slice(0, 26) }))
      })),
      current?.publishedAt ? (0, import_react9.createElement)(Pill, { tone: "ok" }, "\u5DF2\u53D1\u5E03") : (0, import_react9.createElement)(Pill, { tone: "warn" }, "\u672A\u53D1\u5E03"),
      (0, import_react9.createElement)("span", { className: "ms-spacer" }),
      (0, import_react9.createElement)(Button, { small: true, variant: "danger", onClick: remove }, "\u5220\u9664")
    ),
    current ? (0, import_react9.createElement)(
      "div",
      { className: "ms-grid two" },
      (0, import_react9.createElement)(
        Card,
        { title: "\u53D1\u5E03\u524D\u68C0\u67E5" },
        (0, import_react9.createElement)(
          "div",
          { className: "ms-muted", style: { fontSize: 12, marginBottom: 8 } },
          "\u68C0\u67E5\u6807\u9898\u4E0E\u6B63\u6587\u91CC\u7684\u7EDD\u5BF9\u5316\u3001\u4FDD\u8BC1\u3001\u5938\u5927\u8BF4\u6CD5\u3002"
        ),
        (0, import_react9.createElement)(Button, { onClick: runCheck }, "\u8DD1\u4E00\u6B21\u68C0\u67E5"),
        gate ? gate.ok ? (0, import_react9.createElement)("div", { style: { marginTop: 8 } }, (0, import_react9.createElement)(Pill, { tone: "ok" }, "\u901A\u8FC7")) : (0, import_react9.createElement)(
          "div",
          { style: { marginTop: 8 } },
          (0, import_react9.createElement)("div", { className: "ms-muted", style: { fontSize: 12, marginBottom: 4 } }, "\u8FD9\u4E9B\u8BCD\u4F1A\u88AB\u62E6\uFF1A"),
          (0, import_react9.createElement)(
            "div",
            { className: "ms-row", style: { flexWrap: "wrap", gap: 6 } },
            (gate.hits ?? []).map((hit) => (0, import_react9.createElement)(Pill, { key: hit.word, tone: "bad" }, `${hit.word}\uFF08${hit.category}\uFF09`))
          )
        ) : null
      ),
      (0, import_react9.createElement)(
        Card,
        { title: "\u4E24\u8F6E\u8BFB\u6570" },
        (0, import_react9.createElement)(
          "table",
          { className: "ms-table" },
          (0, import_react9.createElement)("thead", null, (0, import_react9.createElement)("tr", null, (0, import_react9.createElement)("th", null, "\u6307\u6807"), (0, import_react9.createElement)("th", null, "\u9996 1 \u5C0F\u65F6"), (0, import_react9.createElement)("th", null, "24 \u5C0F\u65F6"))),
          (0, import_react9.createElement)("tbody", null, METRICS.map(([key2, label]) => (0, import_react9.createElement)(
            "tr",
            { key: key2 },
            (0, import_react9.createElement)("td", null, label),
            (0, import_react9.createElement)("td", { className: "ms-cellnum" }, current.firstHour ? String(current.firstHour[key2]) : "\u2014"),
            (0, import_react9.createElement)("td", { className: "ms-cellnum" }, current.day24 ? String(current.day24[key2]) : "\u2014")
          )))
        ),
        (0, import_react9.createElement)(
          "div",
          { className: "ms-row", style: { marginTop: 8 } },
          (0, import_react9.createElement)(Button, { small: true, onClick: () => setMetricsOpen("firstHour") }, "\u5F55\u9996 1 \u5C0F\u65F6"),
          (0, import_react9.createElement)(Button, { small: true, onClick: () => setMetricsOpen("day24") }, "\u5F55 24 \u5C0F\u65F6")
        )
      )
    ) : null,
    current ? (0, import_react9.createElement)(
      Card,
      { title: "\u6F0F\u6597" },
      funnel ? (0, import_react9.createElement)(
        "div",
        { className: "ms-stack" },
        ...[
          ["\u66DD\u5149", current.day24?.exposure ?? current.firstHour?.exposure ?? 0, ""],
          ["\u70B9\u51FB", current.day24?.clicks ?? current.firstHour?.clicks ?? 0, `${(funnel.ctr * 100).toFixed(1)}%`],
          ["\u5B8C\u8BFB", current.day24?.completions ?? current.firstHour?.completions ?? 0, `${(funnel.completion * 100).toFixed(1)}%`],
          ["\u4E92\u52A8", current.day24?.interactions ?? current.firstHour?.interactions ?? 0, `${(funnel.engagement * 100).toFixed(1)}%`]
        ].map(([label, value, ratio]) => (0, import_react9.createElement)(
          "div",
          { key: label, className: "ms-row" },
          (0, import_react9.createElement)("span", { style: { width: 48 } }, label),
          (0, import_react9.createElement)("b", { className: "ms-cellnum" }, String(value)),
          (0, import_react9.createElement)("span", { className: "ms-spacer" }),
          (0, import_react9.createElement)("span", { className: "ms-muted" }, ratio)
        ))
      ) : (0, import_react9.createElement)("div", { className: "ms-muted", style: { fontSize: 12 } }, "\u8FD8\u6CA1\u6709\u8BFB\u6570\u3002")
    ) : null,
    current && !current.publishedAt ? (0, import_react9.createElement)(
      Card,
      { title: "\u767B\u8BB0\u53D1\u5E03" },
      (0, import_react9.createElement)(
        Field,
        {
          label: "\u6807\u7B7E\u4E09\u6863\uFF08\u4E3B\u9898 / \u95EE\u9898 / \u4EBA\u7FA4\uFF09",
          hint: "\u6BCF\u4E00\u6863\u90FD\u8981\u6709\uFF1A\u53EA\u6253\u4E3B\u9898\u6807\u7B7E\uFF0C\u89E6\u8FBE\u4E0D\u5230\u6B63\u5728\u641C\u95EE\u9898\u7684\u4EBA"
        },
        (0, import_react9.createElement)(
          "div",
          { className: "ms-grid three" },
          (0, import_react9.createElement)(TextInput, {
            value: current.tags?.topic ?? "",
            placeholder: "\u4E3B\u9898",
            onChange: (value) => savePlan({ tags: { ...current.tags ?? {}, topic: value } })
          }),
          (0, import_react9.createElement)(TextInput, {
            value: current.tags?.problem ?? "",
            placeholder: "\u95EE\u9898\uFF08\u7528\u6237\u4F1A\u641C\u7684\u8BCD\uFF09",
            onChange: (value) => savePlan({ tags: { ...current.tags ?? {}, problem: value } })
          }),
          (0, import_react9.createElement)(TextInput, {
            value: current.tags?.audience ?? "",
            placeholder: "\u4EBA\u7FA4",
            onChange: (value) => savePlan({ tags: { ...current.tags ?? {}, audience: value } })
          })
        )
      ),
      (0, import_react9.createElement)(
        Field,
        { label: "\u53D1\u5E03\u94FE\u63A5" },
        (0, import_react9.createElement)(TextInput, { value: current.url, placeholder: "https://\u2026", onChange: () => {
        } })
      ),
      (0, import_react9.createElement)(Button, { variant: "primary", onClick: publish }, "\u767B\u8BB0\u53D1\u5E03")
    ) : null,
    current ? (0, import_react9.createElement)(
      Card,
      { title: "\u516D\u6B65\u6E05\u5355" },
      (0, import_react9.createElement)("div", { className: "ms-stack" }, STEPS.map(([id, label]) => {
        const step = (current.steps ?? []).find((row) => row.step === id) ?? { step: id, did: "", effect: "pool" };
        return (0, import_react9.createElement)(
          "div",
          { key: id, className: "ms-row" },
          (0, import_react9.createElement)("span", { style: { width: 80 } }, label),
          (0, import_react9.createElement)(
            "div",
            { style: { flex: 1 } },
            (0, import_react9.createElement)(TextInput, {
              value: step.did,
              placeholder: "\u8FD9\u4E00\u6B65\u505A\u4E86\u4EC0\u4E48",
              onChange: (value) => {
                const steps = STEPS.map(([each]) => (current.steps ?? []).find((row) => row.step === each) ?? { step: each, did: "", effect: "pool" });
                savePlan({ steps: steps.map((row) => row.step === id ? { ...row, did: value } : row) });
              }
            })
          ),
          (0, import_react9.createElement)(
            "div",
            { style: { width: 110 } },
            (0, import_react9.createElement)(Select, {
              value: step.effect,
              options: EFFECTS,
              onChange: (value) => {
                const steps = STEPS.map(([each]) => (current.steps ?? []).find((row) => row.step === each) ?? { step: each, did: "", effect: "pool" });
                savePlan({ steps: steps.map((row) => row.step === id ? { ...row, effect: value } : row) });
              }
            })
          )
        );
      }))
    ) : null,
    metricsOpen && current ? (0, import_react9.createElement)(MetricsDialog, {
      accountId,
      publishId: current.id,
      round: metricsOpen,
      initial: metricsOpen === "firstHour" ? current.firstHour : current.day24,
      onClose: () => setMetricsOpen(null),
      onSaved: async () => {
        setMetricsOpen(null);
        toast("\u5DF2\u4FDD\u5B58");
        await load();
        await reload();
      }
    }) : null,
    current ? (0, import_react9.createElement)(AttributionBlock, {
      accountId,
      publishId: current.id,
      diagnosis,
      attribution,
      onChanged: async () => {
        await load();
        await reload();
      },
      toast
    }) : null,
    current?.comments?.length ? (0, import_react9.createElement)(
      Card,
      { title: "\u8BC4\u8BBA\u6D1E\u5BDF" },
      (0, import_react9.createElement)("div", { className: "ms-stack" }, current.comments.map((comment, index) => (0, import_react9.createElement)(
        "div",
        {
          key: index,
          className: "ms-row",
          style: { padding: "4px 0", borderBottom: "1px solid var(--dsw-alias-border-subtle, #e6e6ec)" }
        },
        (0, import_react9.createElement)(
          "div",
          { style: { flex: 1 } },
          (0, import_react9.createElement)("div", null, comment.text),
          (0, import_react9.createElement)("div", { className: "ms-muted" }, comment.kind)
        )
      )))
    ) : null
  );
}
function AttributionBlock({ accountId, publishId, diagnosis, attribution, onChanged, toast }) {
  const [targets, setTargets] = (0, import_react9.useState)(["evidence", "priority"]);
  const [delta, setDelta] = (0, import_react9.useState)("2");
  const [busy, setBusy] = (0, import_react9.useState)(false);
  const toggle = (value) => setTargets((current) => current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value]);
  const applyIt = async () => {
    setBusy(true);
    const answer = await post(`/attributions/${publishId}/apply`, {
      accountId,
      targets: targets.length === 0 ? ["none"] : targets,
      priorityDelta: Number(delta) || 0,
      conclusion: diagnosis?.suggestion
    });
    setBusy(false);
    if (!answer?.ok) return toast((answer?.errors ?? ["\u5F52\u56E0\u5931\u8D25"])[0], true);
    toast("\u5DF2\u5199\u56DE");
    await onChanged();
  };
  const undoSelf = async (targetId) => {
    const answer = await del(`/attributions/${attribution.id}/writebacks/${targetId}?accountId=${accountId}`);
    if (!answer?.ok) return toast((answer?.errors ?? ["\u64A4\u9500\u5931\u8D25"])[0], true);
    toast("\u5DF2\u64A4\u9500\u8FD9\u4E00\u6761");
    await onChanged();
  };
  if (attribution) {
    return (0, import_react9.createElement)(
      Card,
      { title: "\u5DF2\u5F52\u56E0 \xB7 \u56DE\u5199\u8BB0\u5F55" },
      attribution.archived ? (0, import_react9.createElement)("div", { className: "ms-muted", style: { fontSize: 12 } }, "\u8FD9\u6761\u53EA\u505A\u4E86\u5B58\u6863\uFF0C\u6CA1\u6709\u5199\u56DE\u4EFB\u4F55\u5730\u65B9\u3002") : null,
      (0, import_react9.createElement)("div", { className: "ms-stack" }, attribution.writeBacks.map((write) => (0, import_react9.createElement)(
        "div",
        {
          key: write.targetId,
          className: "ms-row",
          style: { padding: "5px 0", borderBottom: "1px solid var(--dsw-alias-border-subtle, #e6e6ec)" }
        },
        (0, import_react9.createElement)(
          "div",
          { style: { flex: 1 } },
          (0, import_react9.createElement)("div", null, write.target === "evidence" ? "\u753B\u50CF\u4E8B\u5B9E" : "\u9009\u9898\u4F18\u5148\u7EA7"),
          (0, import_react9.createElement)(
            "div",
            { className: "ms-muted" },
            write.target === "evidence" ? `\u6210\u7ACB\u6B21\u6570 ${write.before} \u2192 ${write.after}` : `\u65E7\u503C ${write.before} \u2192 \u65B0\u503C ${write.after}`
          )
        ),
        (0, import_react9.createElement)(Button, { small: true, variant: "danger", onClick: () => undoSelf(write.targetId) }, "\u64A4\u9500")
      ))),
      (0, import_react9.createElement)(
        "div",
        { className: "ms-muted", style: { fontSize: 12, marginTop: 6 } },
        `\u7ED3\u8BBA\uFF1A${attribution.conclusion}`
      )
    );
  }
  if (!diagnosis) return null;
  return (0, import_react9.createElement)(
    Card,
    { title: "\u5F52\u56E0\uFF1A\u5199\u56DE\u54EA\u91CC\uFF08\u5206\u5F00\u5199\uFF0C\u5404\u770B\u5404\u7684\uFF09" },
    (0, import_react9.createElement)(
      "div",
      { className: "ms-muted", style: { fontSize: 12, marginBottom: 8 } },
      `\u8BCA\u65AD\uFF1A\u5361\u5728${{ click: "\u70B9\u51FB", completion: "\u5B8C\u8BFB", engagement: "\u4E92\u52A8" }[diagnosis.verdict.layer]}\u5C42\uFF08\u57FA\u7EBF\u6765\u81EA${diagnosis.baseline.source === "history" ? "\u5386\u53F2\u5747\u503C" : "\u7ECF\u9A8C\u4E0B\u754C"}\uFF09\xB7 ${diagnosis.verdict.advice}`
    ),
    (0, import_react9.createElement)(
      "label",
      { style: { display: "flex", gap: 8, padding: "4px 0", cursor: "pointer" } },
      (0, import_react9.createElement)("input", { type: "checkbox", checked: targets.includes("evidence"), onChange: () => toggle("evidence") }),
      (0, import_react9.createElement)("span", null, "\u5199\u56DE\u753B\u50CF\u300C\u5DF2\u9A8C\u8BC1\u4E8B\u5B9E\u300D\u2014\u2014 \u5F71\u54CD\u672A\u6765\u6240\u6709\u9009\u9898\u7684\u8BC4\u5206")
    ),
    (0, import_react9.createElement)(
      "label",
      { style: { display: "flex", gap: 8, padding: "4px 0", cursor: "pointer" } },
      (0, import_react9.createElement)("input", { type: "checkbox", checked: targets.includes("priority"), onChange: () => toggle("priority") }),
      (0, import_react9.createElement)("span", null, "\u5199\u56DE\u9009\u9898\u4F18\u5148\u7EA7 \u2014\u2014 \u5F71\u54CD\u773C\u524D\u6392\u4EA7\uFF08\u540C\u6E90\u9009\u9898\u4E00\u8D77\u52A8\uFF09")
    ),
    targets.includes("priority") ? (0, import_react9.createElement)(
      "div",
      { className: "ms-row", style: { margin: "4px 0 8px 24px" } },
      (0, import_react9.createElement)("span", { className: "ms-muted" }, "\u589E\u51CF"),
      (0, import_react9.createElement)("div", { style: { width: 80 } }, (0, import_react9.createElement)(TextInput, { value: delta, onChange: setDelta })),
      (0, import_react9.createElement)("span", { className: "ms-muted" }, targets.length ? "" : "")
    ) : null,
    (0, import_react9.createElement)(
      "div",
      { className: "ms-muted", style: { fontSize: 12, margin: "4px 0 8px" } },
      targets.length === 0 ? "\u4E0D\u52FE\u4EFB\u4F55\u4E00\u9879 = \u53EA\u5B58\u6863\uFF0C\u4E0D\u5199\u56DE\u4EFB\u4F55\u5730\u65B9\u3002" : ""
    ),
    (0, import_react9.createElement)(Button, { variant: "primary", onClick: applyIt, disabled: busy }, busy ? "\u5904\u7406\u4E2D\u2026" : "\u5E94\u7528\u56DE\u5199")
  );
}
function MetricsDialog({ accountId, publishId, round, initial, onClose, onSaved }) {
  const [values, setValues] = (0, import_react9.useState)(() => Object.fromEntries(METRICS.map(([key2]) => [key2, String(initial?.[key2] ?? "")])));
  const [error, setError] = (0, import_react9.useState)("");
  const submit = async () => {
    const metrics = {};
    for (const [key2] of METRICS) metrics[key2] = Number(values[key2] || 0);
    const answer = await post(`/publishes/${publishId}/metrics`, { accountId, round, metrics });
    if (!answer?.ok) return setError((answer?.errors ?? ["\u4FDD\u5B58\u5931\u8D25"]).join("\uFF1B"));
    await onSaved();
  };
  return (0, import_react9.createElement)(
    Dialog,
    {
      title: round === "firstHour" ? "\u5F55\u5165\u9996 1 \u5C0F\u65F6\u6570\u636E" : "\u5F55\u5165 24 \u5C0F\u65F6\u6570\u636E",
      onClose,
      footer: [(0, import_react9.createElement)(Button, { key: "c", onClick: onClose }, "\u53D6\u6D88"), (0, import_react9.createElement)(Button, { key: "s", variant: "primary", onClick: submit }, "\u4FDD\u5B58")]
    },
    error ? (0, import_react9.createElement)("div", { className: "ms-field" }, (0, import_react9.createElement)("div", { className: "ms-error" }, error)) : null,
    (0, import_react9.createElement)("div", { className: "ms-grid two" }, METRICS.map(([key2, label]) => (0, import_react9.createElement)(
      Field,
      { key: key2, label },
      (0, import_react9.createElement)(TextInput, {
        value: values[key2],
        onChange: (value) => setValues((current) => ({ ...current, [key2]: value }))
      })
    ))),
    (0, import_react9.createElement)("div", { className: "ms-muted", style: { fontSize: 12 } }, "\u5B8C\u8BFB\u4E0D\u80FD\u5927\u4E8E\u70B9\u51FB\uFF0C\u70B9\u51FB\u4E0D\u80FD\u5927\u4E8E\u66DD\u5149\u3002")
  );
}

// client/pages/today.js
var import_react10 = require("react");
var STEPS2 = [
  { id: "discover", label: "\u53D1\u73B0", hint: "\u7EBF\u7D22\u672A\u62C6", page: "discover" },
  { id: "teardown", label: "\u62C6\u89E3", hint: "\u4E94\u5C42\u672A\u6EE1", page: "teardown" },
  { id: "idea", label: "\u9009\u9898", hint: "\u5F85\u5199", page: "ideas" },
  { id: "draft", label: "\u4EA4\u7A3F", hint: "\u5728\u5199", page: "drafts" },
  { id: "publish", label: "\u53D1\u5E03", hint: "\u5F85\u53D1", page: "calendar" },
  { id: "attribution", label: "\u5F52\u56E0", hint: "\u7F3A\u6570\u636E", page: "review" }
];
function TodayPage({ state, reload, toast, go }) {
  const accountId = state?.activeAccountId ?? null;
  const [summary, setSummary] = (0, import_react10.useState)(null);
  const [loading, setLoading] = (0, import_react10.useState)(true);
  const load = (0, import_react10.useCallback)(async () => {
    if (!accountId) return;
    setLoading(true);
    const answer = await get("/today", { accountId });
    if (answer?.ok) setSummary(answer);
    else if (answer?.errors) toast(answer.errors[0], true);
    setLoading(false);
  }, [accountId, toast]);
  (0, import_react10.useEffect)(() => {
    load();
  }, [load]);
  if (!accountId) return null;
  if (loading || !summary) return (0, import_react10.createElement)("div", { className: "ms-page" }, (0, import_react10.createElement)(Card, null, (0, import_react10.createElement)(Empty, null, "\u8F7D\u5165\u4E2D\u2026")));
  return (0, import_react10.createElement)(
    "div",
    { className: "ms-page" },
    summary.stale ? (0, import_react10.createElement)(
      Card,
      null,
      (0, import_react10.createElement)(
        "div",
        { className: "ms-row" },
        (0, import_react10.createElement)(Pill, { tone: "warn" }, "\u8BE5\u52A8\u624B\u4E86"),
        (0, import_react10.createElement)("span", null, summary.staleDays === null ? "\u8FD9\u4E2A\u8D26\u53F7\u8FD8\u4E00\u6761\u90FD\u6CA1\u53D1\u8FC7\u3002" : `\u5DF2\u7ECF ${summary.staleDays} \u5929\u6CA1\u53D1\u5185\u5BB9\u4E86\u3002`)
      )
    ) : null,
    (0, import_react10.createElement)(
      "div",
      { style: { display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: 8 } },
      STEPS2.map((step) => (0, import_react10.createElement)(
        "div",
        {
          key: step.id,
          onClick: () => go(step.page),
          style: {
            border: "1px solid var(--dsw-alias-border-subtle, #e6e6ec)",
            borderRadius: 10,
            padding: 10,
            cursor: "pointer",
            background: summary.steps[step.id] > 0 ? "var(--dsw-alias-bg-subtle, rgba(127,127,127,.07))" : "transparent"
          }
        },
        (0, import_react10.createElement)("div", { style: { fontSize: 11, opacity: 0.6 } }, step.label),
        (0, import_react10.createElement)("div", { style: { fontSize: 22, fontWeight: 650 } }, String(summary.steps[step.id] ?? 0)),
        (0, import_react10.createElement)("div", { className: "ms-muted", style: { fontSize: 11 } }, step.hint)
      ))
    ),
    (0, import_react10.createElement)(
      "div",
      { className: "ms-grid two" },
      (0, import_react10.createElement)(
        Card,
        { title: "\u4ECA\u5929\u8BE5\u5199" },
        summary.write ? (0, import_react10.createElement)(
          "div",
          null,
          (0, import_react10.createElement)("div", { style: { fontSize: 20, fontWeight: 650 } }, `#${summary.write.no}`),
          (0, import_react10.createElement)("div", { className: "ms-muted", style: { margin: "4px 0 8px" } }, summary.write.problem),
          (0, import_react10.createElement)(Button, { small: true, onClick: () => go("ideas") }, "\u53BB\u9009\u9898\u6C60")
        ) : (0, import_react10.createElement)(Empty, null, "\u6CA1\u6709\u5F85\u5199\u9009\u9898\u3002\u53BB\u53D1\u73B0\u6216\u53D6\u6750\u3002")
      ),
      (0, import_react10.createElement)(
        Card,
        { title: "\u8BE5\u53BB\u6284\u6570" },
        summary.owedReadings.length === 0 ? (0, import_react10.createElement)(Empty, null, "\u6570\u636E\u90FD\u9F50\u4E86\u3002") : (0, import_react10.createElement)("div", { className: "ms-stack" }, summary.owedReadings.map((row) => (0, import_react10.createElement)(
          "div",
          {
            key: row.id,
            className: "ms-row"
          },
          (0, import_react10.createElement)("span", { style: { flex: 1 } }, "\u6709\u4E00\u6761\u53D1\u5E03\u8FD8\u7F3A 24 \u5C0F\u65F6\u6570\u636E"),
          (0, import_react10.createElement)(Button, { small: true, onClick: () => go("review") }, "\u53BB\u8865")
        )))
      )
    ),
    (0, import_react10.createElement)(
      Card,
      { title: "\u5F52\u56E0\u6559\u7ED9\u6211\u7684" },
      summary.facts.length === 0 ? (0, import_react10.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u5F52\u56E0\u7ED3\u8BBA\u3002\u7CFB\u7EDF\u4E0D\u4F1A\u81EA\u5DF1\u5F80\u753B\u50CF\u91CC\u585E\u4E8B\u5B9E\u3002") : (0, import_react10.createElement)("div", { className: "ms-stack" }, summary.facts.map((fact) => (0, import_react10.createElement)(
        "div",
        {
          key: fact.id,
          style: { borderLeft: "2px solid var(--dsw-alias-accent-primary, #0a84ff)", paddingLeft: 10 }
        },
        (0, import_react10.createElement)("div", null, fact.text),
        (0, import_react10.createElement)("div", { className: "ms-muted", style: { fontSize: 11 } }, `${fact.origin === "attribution" ? "\u6765\u81EA\u5F52\u56E0" : "\u624B\u52A8\u6DFB\u52A0"} \xB7 \u6210\u7ACB ${fact.times} \u6B21`)
      )))
    )
  );
}

// client/pages/trash.js
var import_react11 = require("react");
var KIND_LABEL = {
  discovery: "\u7EBF\u7D22",
  teardown: "\u62C6\u89E3",
  material: "\u53D6\u6750",
  idea: "\u9009\u9898",
  draft: "\u5DE5\u5355",
  publish: "\u53D1\u5E03"
};
function TrashPage({ state, reload, toast }) {
  const accountId = state?.activeAccountId ?? null;
  const [items, setItems] = (0, import_react11.useState)([]);
  const [loading, setLoading] = (0, import_react11.useState)(true);
  const load = (0, import_react11.useCallback)(async () => {
    if (!accountId) return;
    setLoading(true);
    const answer = await get("/trash", { accountId });
    if (answer?.ok) setItems(answer.items);
    else if (answer?.errors) toast(answer.errors[0], true);
    setLoading(false);
  }, [accountId, toast]);
  (0, import_react11.useEffect)(() => {
    load();
  }, [load]);
  const restore = (0, import_react11.useCallback)(async (entry) => {
    const answer = await post(`/trash/${entry.id}/restore`, { accountId });
    if (!answer?.ok) return toast((answer?.errors ?? ["\u6062\u590D\u5931\u8D25"])[0], true);
    toast("\u5DF2\u6062\u590D");
    await load();
    await reload();
  }, [accountId, load, reload, toast]);
  const purge = (0, import_react11.useCallback)(async (entry) => {
    const answer = await del(`/trash/${entry.id}?accountId=${accountId}`);
    if (!answer?.ok) return toast("\u5220\u9664\u5931\u8D25", true);
    toast("\u5DF2\u5F7B\u5E95\u5220\u9664");
    await load();
    await reload();
  }, [accountId, load, reload, toast]);
  const emptyAll = (0, import_react11.useCallback)(async () => {
    const answer = await del(`/trash?accountId=${accountId}`);
    if (!answer?.ok) return toast("\u6E05\u7A7A\u5931\u8D25", true);
    toast(`\u5DF2\u6E05\u7A7A ${answer.removed} \u6761`);
    await load();
    await reload();
  }, [accountId, load, reload, toast]);
  const exportAll = (0, import_react11.useCallback)(async () => {
    const answer = await get("/export");
    if (!answer?.ok) return toast("\u5BFC\u51FA\u5931\u8D25", true);
    const blob = new Blob([JSON.stringify(answer.document, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `\u5185\u5BB9\u51B3\u7B56-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast("\u5DF2\u5BFC\u51FA");
  }, [toast]);
  const importAll = (0, import_react11.useCallback)(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const text = await file.text();
      let document2;
      try {
        document2 = JSON.parse(text);
      } catch {
        return toast("\u8FD9\u4E2A\u6587\u4EF6\u4E0D\u662F\u5408\u6CD5 JSON", true);
      }
      const answer = await post("/import", { document: document2 });
      if (!answer?.ok) return toast((answer?.errors ?? ["\u5BFC\u5165\u5931\u8D25"])[0], true);
      toast("\u5DF2\u5BFC\u5165");
      await load();
      await reload();
    };
    input.click();
  }, [load, reload, toast]);
  if (!accountId) return null;
  return (0, import_react11.createElement)(
    "div",
    { className: "ms-page" },
    (0, import_react11.createElement)(
      Card,
      { title: "\u6570\u636E" },
      (0, import_react11.createElement)(
        "div",
        { className: "ms-row" },
        (0, import_react11.createElement)(Button, { onClick: exportAll }, "\u5BFC\u51FA\u5168\u90E8\u6570\u636E"),
        (0, import_react11.createElement)(Button, { onClick: importAll }, "\u4ECE\u6587\u4EF6\u5BFC\u5165"),
        (0, import_react11.createElement)(
          "span",
          { className: "ms-muted", style: { fontSize: 12 } },
          "\u5BFC\u51FA\u662F\u4E00\u4E2A JSON \u6587\u4EF6\uFF0C\u5BFC\u5165\u4F1A\u8986\u76D6\u5F53\u524D\u5168\u90E8\u6570\u636E\u3002"
        )
      )
    ),
    (0, import_react11.createElement)(
      "div",
      { className: "ms-row", style: { marginBottom: 8 } },
      (0, import_react11.createElement)("b", null, `\u56DE\u6536\u7AD9\uFF08${items.length}\uFF09`),
      (0, import_react11.createElement)("span", { className: "ms-spacer" }),
      items.length > 0 ? (0, import_react11.createElement)(Button, { small: true, variant: "danger", onClick: emptyAll }, "\u6E05\u7A7A\u56DE\u6536\u7AD9") : null
    ),
    loading ? (0, import_react11.createElement)(Card, null, (0, import_react11.createElement)(Empty, null, "\u8F7D\u5165\u4E2D\u2026")) : items.length === 0 ? (0, import_react11.createElement)(Card, null, (0, import_react11.createElement)(Empty, null, "\u56DE\u6536\u7AD9\u662F\u7A7A\u7684\u3002")) : (0, import_react11.createElement)(
      Card,
      null,
      (0, import_react11.createElement)(
        "table",
        { className: "ms-table" },
        (0, import_react11.createElement)("thead", null, (0, import_react11.createElement)(
          "tr",
          null,
          (0, import_react11.createElement)("th", { style: { width: 70 } }, "\u7C7B\u578B"),
          (0, import_react11.createElement)("th", null, "\u5185\u5BB9"),
          (0, import_react11.createElement)("th", { style: { width: 150 } }, "\u5220\u9664\u65F6\u95F4"),
          (0, import_react11.createElement)("th", { style: { width: 140 } }, "")
        )),
        (0, import_react11.createElement)("tbody", null, items.map((entry) => (0, import_react11.createElement)(
          "tr",
          { key: entry.id },
          (0, import_react11.createElement)("td", null, (0, import_react11.createElement)(Pill, null, KIND_LABEL[entry.kind] ?? entry.kind)),
          (0, import_react11.createElement)("td", null, entry.item?.title || entry.item?.problem || entry.item?.name || "\u2014"),
          (0, import_react11.createElement)("td", { className: "ms-muted" }, new Date(entry.at).toLocaleString()),
          (0, import_react11.createElement)("td", null, (0, import_react11.createElement)(
            "div",
            { className: "ms-actions" },
            (0, import_react11.createElement)(Button, { small: true, onClick: () => restore(entry) }, "\u6062\u590D"),
            (0, import_react11.createElement)(Button, { small: true, variant: "danger", onClick: () => purge(entry) }, "\u5F7B\u5E95\u5220\u9664")
          ))
        )))
      )
    )
  );
}

// client/app.js
var NAV = [
  {
    section: "\u51B3\u7B56",
    items: [
      { id: "today", label: "\u4ECA\u65E5" },
      { id: "calendar", label: "\u6392\u4EA7" }
    ]
  },
  {
    section: "\u8F93\u5165",
    items: [
      { id: "discover", label: "\u53D1\u73B0", count: "discoveries" },
      { id: "teardown", label: "\u62C6\u89E3", count: "teardowns" },
      { id: "ideas", label: "\u9009\u9898", count: "ideas" }
    ]
  },
  {
    section: "\u4EA7\u51FA",
    items: [
      { id: "drafts", label: "\u5DE5\u5355", count: "drafts" },
      { id: "review", label: "\u590D\u76D8", count: "publishes" }
    ]
  },
  {
    section: "\u8D44\u4EA7\u4E0E\u8BBE\u7F6E",
    items: [
      { id: "assets", label: "\u8D44\u4EA7\u5E93" },
      { id: "account", label: "\u8D26\u53F7\u753B\u50CF" },
      { id: "trash", label: "\u56DE\u6536\u7AD9", count: "trash" }
    ]
  }
];
var PLACEHOLDER = {
  today: 8,
  calendar: 6,
  discover: 2,
  teardown: 3,
  ideas: 4,
  drafts: 5,
  review: 7,
  trash: 8
};
var TITLES = {
  today: ["\u4ECA\u65E5", "\u6309\u4F18\u5148\u7EA7\u6392\u597D\u7684\u4E8B"],
  calendar: ["\u6392\u4EA7", "\u8FD9\u4E00\u5468\u54EA\u51E0\u5929\u53D1\u4EC0\u4E48"],
  discover: ["\u53D1\u73B0", "\u7EBF\u7D22\u4ECE\u8FD9\u91CC\u8FDB\u6765"],
  teardown: ["\u7206\u6B3E\u62C6\u89E3", "\u4E94\u5C42\u6846\u67B6 \xB7 \u843D\u70B9\u53E5\u9F50\u5168\u624D\u7B97\u62C6\u5B8C"],
  ideas: ["\u9009\u9898\u6C60", "\u53D7\u4F17 \xB7 \u89D2\u5EA6 \xB7 \u6765\u6E90\u90FD\u53EF\u8FFD"],
  drafts: ["\u5185\u5BB9\u5DE5\u5355", "\u4ECE\u7075\u611F\u5230\u5DF2\u53D1"],
  review: ["\u590D\u76D8", "\u6F0F\u6597\u5F52\u56E0 \xB7 \u5206\u5F00\u56DE\u5199"],
  assets: ["\u8D44\u4EA7\u5E93", "\u53D7\u4F17 / \u89D2\u5EA6 / \u94A9\u5B50 / \u7CFB\u5217"],
  account: ["\u8D26\u53F7\u753B\u50CF", "\u5168\u7CFB\u7EDF\u7684\u6E90\u5934"],
  trash: ["\u56DE\u6536\u7AD9", "\u5220\u6389\u7684\u90FD\u5728\u8FD9\uFF0C\u53EF\u6062\u590D"]
};
function MediaStudioApp() {
  const [page, setPage] = (0, import_react12.useState)("assets");
  const [focusId, setFocusId] = (0, import_react12.useState)(null);
  const [state, setState] = (0, import_react12.useState)(null);
  const [loading, setLoading] = (0, import_react12.useState)(true);
  const toast = useToast();
  const reload = (0, import_react12.useCallback)(async () => {
    const next = await get("/state");
    if (next?.ok) setState(next);
    else if (next?.errors) toast.show(next.errors[0], true);
    setLoading(false);
  }, [toast]);
  (0, import_react12.useEffect)(() => {
    reload();
  }, [reload]);
  const accountId = state?.activeAccountId ?? null;
  const counts = state?.counts ?? {};
  const needsAccount = !loading && !accountId;
  const renderPage = () => {
    if (needsAccount) {
      return (0, import_react12.createElement)("div", { className: "ms-page" }, (0, import_react12.createElement)(
        "div",
        { className: "ms-card" },
        (0, import_react12.createElement)(Empty, null, "\u8FD8\u6CA1\u6709\u8D26\u53F7\u3002\u5148\u5728\u300C\u8D26\u53F7\u753B\u50CF\u300D\u5EFA\u4E00\u4E2A \u2014\u2014 \u5B9A\u4F4D\u53E5\u4E09\u683C\u7F3A\u4E00\u4E0D\u53EF\u3002"),
        (0, import_react12.createElement)(
          "div",
          { className: "ms-row", style: { justifyContent: "center" } },
          (0, import_react12.createElement)(Button, { variant: "primary", onClick: () => setPage("account") }, "\u53BB\u5EFA\u8D26\u53F7")
        )
      ));
    }
    if (page === "account") {
      return (0, import_react12.createElement)(AccountPage, { state, reload, toast: toast.show });
    }
    if (page === "assets") {
      return (0, import_react12.createElement)(AssetsPage, { state, reload, toast: toast.show });
    }
    if (page === "discover") {
      return (0, import_react12.createElement)(DiscoverPage, {
        state,
        reload,
        toast: toast.show,
        onOpenTeardown: (teardown) => {
          setFocusId(teardown?.id ?? null);
          setPage("teardown");
        }
      });
    }
    if (page === "teardown") {
      return (0, import_react12.createElement)(TeardownPage, { state, reload, toast: toast.show, focus: focusId });
    }
    if (page === "ideas") {
      return (0, import_react12.createElement)(IdeasPage, { state, reload, toast: toast.show, onDraft: () => setPage("drafts") });
    }
    if (page === "drafts") {
      return (0, import_react12.createElement)(DraftsPage, { state, reload, toast: toast.show });
    }
    if (page === "calendar") {
      return (0, import_react12.createElement)(CalendarPage, {
        state,
        reload,
        toast: toast.show,
        onOpenReview: (publishId) => {
          setFocusId(publishId);
          setPage("review");
        }
      });
    }
    if (page === "review") {
      return (0, import_react12.createElement)(ReviewPage, { state, reload, toast: toast.show, focus: focusId });
    }
    if (page === "today") {
      return (0, import_react12.createElement)(TodayPage, { state, reload, toast: toast.show, go: setPage });
    }
    if (page === "trash") {
      return (0, import_react12.createElement)(TrashPage, { state, reload, toast: toast.show });
    }
    const slice = PLACEHOLDER[page];
    return (0, import_react12.createElement)("div", { className: "ms-page" }, (0, import_react12.createElement)(
      "div",
      { className: "ms-card" },
      (0, import_react12.createElement)(Empty, null, `\u8FD9\u4E00\u9875\u7531\u5207\u7247 ${slice} \u5B9E\u73B0\uFF0C\u8FD8\u6CA1\u8F6E\u5230\u5B83\u3002`),
      (0, import_react12.createElement)(
        "div",
        { className: "ms-muted", style: { textAlign: "center" } },
        "\u5F53\u524D\u53EF\u7528\uFF1A\u8D26\u53F7\u753B\u50CF\u3001\u8D44\u4EA7\u5E93\u3002"
      )
    ));
  };
  const [title, subtitle] = TITLES[page] ?? ["\u5185\u5BB9\u51B3\u7B56", ""];
  return (0, import_react12.createElement)(
    "div",
    { className: "ms-root" },
    (0, import_react12.createElement)(Styles),
    (0, import_react12.createElement)(
      "div",
      { className: "ms-toolbar" },
      (0, import_react12.createElement)("div", null, (0, import_react12.createElement)("h1", null, title), (0, import_react12.createElement)("div", { className: "ms-sub" }, subtitle)),
      (0, import_react12.createElement)("span", { className: "ms-spacer" }),
      state?.account ? (0, import_react12.createElement)("span", { className: "ms-muted" }, state.account.name) : null
    ),
    (0, import_react12.createElement)(
      "div",
      { className: "ms-body", style: { display: "flex", gap: 14 } },
      (0, import_react12.createElement)(
        "nav",
        { className: "ms-nav", style: { width: 150, flex: "0 0 auto" } },
        NAV.map((group) => (0, import_react12.createElement)(
          "div",
          { key: group.section, style: { marginBottom: 12 } },
          (0, import_react12.createElement)("div", { className: "ms-muted", style: { padding: "4px 8px", fontSize: 11 } }, group.section),
          group.items.map(
            (item) => (0, import_react12.createElement)(
              "button",
              {
                key: item.id,
                type: "button",
                className: "ms-btn ms-ghost",
                style: {
                  display: "flex",
                  width: "100%",
                  justifyContent: "space-between",
                  marginBottom: 2,
                  background: page === item.id ? "var(--dsw-alias-bg-subtle, rgba(127,127,127,.1))" : "transparent",
                  fontWeight: page === item.id ? 600 : 400
                },
                onClick: () => setPage(item.id)
              },
              (0, import_react12.createElement)("span", null, item.label),
              item.count && counts[item.count] ? (0, import_react12.createElement)("span", { className: "ms-muted" }, String(counts[item.count])) : null
            )
          )
        ))
      ),
      (0, import_react12.createElement)("div", { style: { flex: 1, minWidth: 0 } }, loading ? (0, import_react12.createElement)(Empty, null, "\u8F7D\u5165\u4E2D\u2026") : renderPage())
    ),
    toast.node
  );
}

// client/ui/icon.js
var import_react13 = require("react");
function Icon({ size = 18, className }) {
  return (0, import_react13.createElement)(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.6,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className,
      "aria-hidden": true
    },
    (0, import_react13.createElement)("rect", { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.5 }),
    (0, import_react13.createElement)("path", { d: "M7.5 15.5l3.2-3.6 2.6 2.4 3.4-4.4" }),
    (0, import_react13.createElement)("path", { d: "M7.5 8.5h5" })
  );
}

// client/index.js
var KEY = "media-studio";
var ORDER = 6;
var LABEL = "\u5185\u5BB9\u51B3\u7B56";
function apply(ctx) {
  ctx.slots.inject("main", () => ctx.slots.register({ name: "main", key: KEY }, MediaStudioApp));
  const dispose = ctx.slots.inject("sidebar.panellist", () => ctx.slots.register(
    {
      name: "sidebar.panellist",
      id: KEY,
      order: ORDER,
      label: () => LABEL
    },
    Icon
  ));
  if (typeof dispose === "function") ctx.effect(() => dispose, "dsh-vyra-media-studio: sidebar entry");
}
var inject = ["slots"];

return module.exports}})
