"use client";
import Image from "next/image";
import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Workspace } from "@/components/Workspace";
import { navigateHash, readHash, resolveRoute } from "@/lib/public-routes";
import templates from "./templates.json";
import "./evidence.css";
import "./public.css";

type View = "welcome" | "wechat" | "password" | "register" | "reset";
type Overlay = "terms" | "privacy" | "about" | null;
const loginHelp = "微信扫码登录暂未开放，请使用已有账号和密码登录。";
function loginMarkup(html: string, view: "wechat" | "password") {
  const labelled = html.replace("微信登录 / 注册", "微信（未开放）");
  return view === "password"
    ? labelled.replace(/<form\b[^>]*>/, `$&<p class="public-login-help">${loginHelp}</p>`)
    : labelled.replace("请使用微信扫描二维码登录 / 注册", loginHelp).replace("登录/注册即同意", "");
}
const pageTemplates = {
  ...templates,
  wechat: loginMarkup(templates.wechat, "wechat"),
  password: loginMarkup(templates.password, "password"),
  mobileWechat: loginMarkup(templates.mobileWechat, "wechat"),
  mobilePassword: loginMarkup(templates.mobilePassword, "password"),
};
const EvidenceMarkup = memo(function EvidenceMarkup({ html, floating = false }: { html: string; floating?: boolean }) { return <div className={floating ? "v-binder-follower-content" : undefined} v-placement={floating ? "top" : undefined} dangerouslySetInnerHTML={{ __html: html }} />; });
function subscribeViewport(callback: () => void) { const media = window.matchMedia("(max-width: 639px)"); media.addEventListener("change", callback); return () => media.removeEventListener("change", callback); }
const returnKey = "xingyue-login-return";
function subscribe(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener("popstate", callback);
  return () => { window.removeEventListener("hashchange", callback); window.removeEventListener("popstate", callback); };
}
export function PublicApp({ authenticated }: { authenticated: boolean }) {
  const hash = useSyncExternalStore(subscribe, readHash, () => "/");
  const route = resolveRoute(hash, authenticated);
  useEffect(() => {
    if (hash !== readHash()) return;
    if (route.redirect) {
      if (!authenticated && route.redirect === "/login" && !["/", "/login", "/welcome"].includes(hash)) sessionStorage.setItem(returnKey, hash);
      navigateHash(route.redirect, true);
    }
    window.scrollTo(0, 0);
  }, [hash, route.redirect, authenticated]);
  if (!route.public && authenticated && !route.redirect) return <Workspace route={route.path} onNavigate={navigateHash} />;
  if (route.public && /^\/(bind|creator|lesson)\//.test(route.path)) return <div className="public-site public-unavailable"><Image src="/images/public/logo.jpeg" alt="星月写作" width={60} height={60} /><h1>星月写作</h1><p>此链接需要有效的公开内容参数。</p><a href="#/welcome">返回首页</a></div>;
  const pathname = route.path.split("?")[0];
  const page = pathname === "/register" ? "register" : pathname === "/reset" ? "reset" : pathname === "/login" || route.redirect === "/login" ? "password" : "welcome";
  return <PublicPage key={page} initialView={page} authenticated={authenticated} />;
}
function PublicPage({ initialView, authenticated }: { initialView: View; authenticated: boolean }) {
  const mobile = useSyncExternalStore(subscribeViewport, () => window.innerWidth < 640, () => false);
  const [view, setView] = useState<View>(initialView);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [countryOpen, setCountryOpen] = useState(false);
  const countryCode = useRef("86");
  const [contact, setContact] = useState<"phone" | "follow" | null>(null);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const content = useRef<HTMLDivElement>(null), dialog = useRef<HTMLDivElement>(null);
  const ctaTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (ctaTimer.current) clearTimeout(ctaTimer.current); }, []);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const country = content.current?.querySelector(".n-base-selection");
    country?.classList.toggle("n-base-selection--active", countryOpen);
    country?.classList.toggle("n-base-selection--focus", countryOpen);
    country?.setAttribute("aria-expanded", String(countryOpen));
  }, [countryOpen, view, mobile]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const root = content.current;
    if (!root) return;
    const header = root.querySelector("header");
    let previous = window.scrollY;
    const scroll = () => {
      const top = window.scrollY, hidden = top >= previous && top >= 50;
      header?.classList.toggle("-translate-y-full", hidden); header?.classList.toggle("translate-y-0", !hidden);
      previous = top;
      root.querySelectorAll(".animate-on-scroll").forEach(node => {
        const rect = node.getBoundingClientRect();
        if (rect.top < window.innerHeight * 0.85 && rect.bottom > 0) node.classList.add("animate-in");
      });
    };
    scroll();
    window.addEventListener("scroll", scroll, { passive: true });
    root.querySelectorAll<HTMLElement>("a:not([href])").forEach(link => { link.tabIndex = 0; link.setAttribute("role", "button"); });
    root.querySelectorAll<HTMLElement>("[data-name]").forEach(tab => { tab.tabIndex = 0; tab.setAttribute("role", "tab"); tab.setAttribute("aria-selected", String(tab.classList.contains("n-tabs-tab--active"))); });
    root.querySelector(".n-tabs-wrapper")?.setAttribute("role", "tablist");
    if (mobile && view === "password") { const tabs = root.querySelector<HTMLElement>(".v-x-scroll"); if (tabs) tabs.scrollLeft = 2; }
    root.querySelectorAll<HTMLInputElement>(".n-input__input-el").forEach((input, index) => {
      input.name = view === "password" ? index === 0 ? "username" : "password" : ["mobile", "captcha", "password", "confirm_password", "invite_code"][index];
      if (view === "password") input.autocomplete = index === 0 ? "username" : "current-password";
    });
    const country = root.querySelector<HTMLElement>(".n-base-selection");
    if (country) { country.tabIndex = 0; country.setAttribute("role", "combobox"); country.setAttribute("aria-label", "国家和地区"); country.classList.add("public-country-trigger"); }
    const checkbox = root.querySelector<HTMLElement>(".n-checkbox");
    if (checkbox) { checkbox.setAttribute("role", "checkbox"); checkbox.setAttribute("aria-checked", "false"); checkbox.tabIndex = 0; }
    root.querySelectorAll<HTMLElement>(".n-input__eye").forEach(eye => { eye.tabIndex = 0; eye.setAttribute("role", "button"); eye.setAttribute("aria-label", "显示密码"); });
    root.querySelectorAll<HTMLAnchorElement>("a").forEach(link => {
      const text = link.textContent?.trim();
      if (text === "关于我们") link.classList.add("public-about-trigger");
      if (text === "注册") link.href = "#/register";
      if (text === "重置密码") link.href = "#/reset";
      if (text === "返回登录") link.href = "#/login";
      if (link.target === "_blank") link.rel = "noreferrer noopener";
    });
    return () => { window.removeEventListener("scroll", scroll); };
  }, [view, mobile]);
  useEffect(() => {
    if (!overlay) return;
    const root = dialog.current, previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const modal = root?.querySelector<HTMLElement>('[role="dialog"]') || root;
    modal?.setAttribute("role", "dialog"); modal?.setAttribute("aria-modal", "true");
    modal?.setAttribute("aria-label", overlay === "terms" ? "用户协议" : overlay === "privacy" ? "隐私政策" : "关于我们");
    modal?.setAttribute("tabindex", "-1"); modal?.focus({ preventScroll: true });
    function keyboard(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); setOverlay(null); setContact(null); }
      if (event.key === "Tab" && root) {
        const items = [...root.querySelectorAll<HTMLElement>('button,a[href],[tabindex="0"]')].filter(item => item.offsetParent !== null);
        if (!items.length) { event.preventDefault(); return; }
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === modal)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === modal)) { event.preventDefault(); first.focus(); }
      }
    }
    document.addEventListener("keydown", keyboard);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", keyboard); opener.current?.focus({ preventScroll: true }); };
  }, [overlay]);
  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement, element = target.closest<HTMLElement>("a,button,[data-name],.n-checkbox,.n-input__eye,.n-base-selection");
    if (!(event.target as HTMLElement).closest(".n-base-selection")) setCountryOpen(false);
    if (!element) return;
    const text = element.textContent?.trim() || "";
    if (element.matches(".n-base-selection")) { setCountryOpen(!countryOpen); return; }
    setCountryOpen(false);
    if (element.matches("[data-name]")) { setView(element.dataset.name === "wechat" ? "wechat" : "password"); return; }
    if (element.matches(".n-input__eye")) {
      const input = element.closest(".n-input")?.querySelector<HTMLInputElement>("input");
      if (input && !input.disabled) { input.type = input.type === "password" ? "text" : "password"; element.setAttribute("aria-label", input.type === "text" ? "隐藏密码" : "显示密码"); } return;
    }
    if (text === "用户协议" || text === "隐私政策" || text === "关于我们") {
      event.preventDefault(); opener.current = document.activeElement as HTMLElement;
      setOverlay(text === "用户协议" ? "terms" : text === "隐私政策" ? "privacy" : "about"); return;
    }
    if (element.matches(".n-checkbox")) {
      const checked = element.getAttribute("aria-checked") !== "true";
      element.setAttribute("aria-checked", String(checked)); element.classList.toggle("n-checkbox--checked", checked);
      const submit = content.current?.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submit) { submit.disabled = !checked; submit.tabIndex = checked ? 0 : -1; submit.classList.toggle("n-button--disabled", !checked); } return;
    }
    if (/^(开始写作|立即开始创作)$/.test(text)) { event.preventDefault(); (element as HTMLButtonElement).disabled = true; ctaTimer.current = setTimeout(() => navigateHash(authenticated ? "/books" : "/login"), 300); return; }
    if (text === "获取验证码") {
      event.preventDefault();
      const mobile = content.current?.querySelector<HTMLInputElement>('[name="mobile"]')?.value || "";
      setNotice((countryCode.current === "86" ? /^1\d{10}$/ : /^\d{1,11}$/).test(mobile) ? "本地版本暂不提供手机验证码服务，请使用已有账号登录。" : "请输入正确的手机号");
    }
  }
  function handleInput(event: React.FormEvent<HTMLDivElement>) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    input.closest(".n-input")?.classList.toggle("has-value", Boolean(input.value));
    if (input.name === "password" && view !== "password") {
      const confirm = content.current?.querySelector<HTMLInputElement>('[name="confirm_password"]'), valid = /^(?=.*[A-Za-z])(?=.*\d)\S{8,30}$/.test(input.value);
      if (confirm) { confirm.disabled = !valid; confirm.closest(".n-input")?.classList.toggle("n-input--disabled", !valid); }
    }
  }
  async function submit(event: React.FormEvent<HTMLDivElement>) {
    event.preventDefault();
    if (pending || !(event.target instanceof HTMLFormElement)) return;
    const data = new FormData(event.target), password = String(data.get("password") || "");
    if (view !== "password") {
      if (!(countryCode.current === "86" ? /^1\d{10}$/ : /^\d{1,11}$/).test(String(data.get("mobile") || ""))) { setNotice("请输入正确的手机号"); return; }
      if (!data.get("captcha")) { setNotice("请输入验证码"); return; }
      if (!/^(?=.*[A-Za-z])(?=.*\d)\S{8,30}$/.test(password)) { setNotice("密码需为8–30位，至少包含字母和数字，不能包含空格"); return; }
      if (password !== data.get("confirm_password")) { setNotice("两次输入的密码不一致"); return; }
      setNotice("本地版本暂不提供手机注册或密码重置服务，请使用已有账号登录。"); return;
    }
    const username = String(data.get("username") || "");
    if (!username || !password) { setNotice("请输入账号和密码。"); return; }
    setPending(true);
    try {
      const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
      const result: { error?: string } = await response.json();
      if (!response.ok) { setNotice(result.error || "登录失败，请重新输入。"); return; }
      const destination = sessionStorage.getItem(returnKey) || "/books"; sessionStorage.removeItem(returnKey);
      window.location.assign("/#" + (destination.startsWith("/") && !destination.startsWith("//") ? destination : "/books"));
      window.location.reload();
    } catch { setNotice("网络连接失败，请稍后重试。"); } finally { setPending(false); }
  }
  return <div className="public-site" data-app-theme="skin" data-app-theme-tone="light" data-chapter-skin="frost">
    <div ref={content} className="app-appearance-shell" data-appearance="skin" data-route={view === "welcome" ? "welcome" : view === "register" ? "register" : view === "reset" ? "reset" : "login"} onClick={handleClick} onInput={handleInput} onSubmit={submit} onFocus={event => (event.target as HTMLElement).closest(".n-input")?.classList.add("n-input--focus")} onBlur={event => (event.target as HTMLElement).closest(".n-input")?.classList.remove("n-input--focus")} onKeyDown={event => {
      const target = event.target as HTMLElement;
      if (event.key === "Escape") setCountryOpen(false);
      if ((event.key === "Enter" || event.key === " ") && target.matches('[role="tab"],[role="checkbox"],[role="button"],[role="combobox"]')) { event.preventDefault(); target.click(); }
    }} ><EvidenceMarkup html={mobile ? pageTemplates[({ welcome: "mobileWelcome", wechat: "mobileWechat", password: "mobilePassword", register: "mobileRegister", reset: "mobileReset" } as const)[view]] : pageTemplates[view]} /></div>
    {countryOpen && <div className="public-country-menu" onClick={event => {
      const option = (event.target as HTMLElement).closest(".n-base-select-option");
      const value = option?.querySelector(".n-base-select-option__content")?.textContent?.trim();
      if (value) {
        countryCode.current = value.match(/^\+(\d+)/)?.[1] || "86";
        const label = content.current?.querySelector(".n-base-selection-label");
        if (label) { const rendered = label.querySelector(".n-base-selection-label__render-label") || label.querySelector(".n-base-selection-label__render-label-wrapper"); if (rendered) rendered.textContent = value; }
        setCountryOpen(false);
      }
    }}><EvidenceMarkup html={templates.country} /></div>}
    {overlay && <div ref={dialog} className={overlay === "about" ? "public-about-layer" : "public-dialog-layer"} onMouseOver={event => {
      const text = (event.target as HTMLElement).closest("button")?.textContent?.trim();
      if (text === "联系电话") setContact("phone");
      if (text === "关注微信") setContact("follow");
    }} onClick={event => {
      const target = event.target as HTMLElement;
      if (target.closest(".agreement-close-btn,.n-modal-mask,.public-about-close") || (overlay === "about" && target === event.currentTarget)) setOverlay(null);
      if (target.closest("button")?.textContent?.trim() === "关注微信") setContact("follow");
      if (target.closest("button")?.textContent?.trim() === "联系电话") setContact("phone");
    }}>
      <EvidenceMarkup html={templates[overlay]} floating={overlay === "about"} />
      {overlay === "about" && contact && <div className={"public-contact public-contact-" + contact} onMouseLeave={() => setContact(null)}><EvidenceMarkup html={templates[contact]} floating /></div>}
      
    </div>}
    {(notice || pending) && <div className="public-notice" role="status">{pending ? "正在登录…" : notice}</div>}
  </div>;
}
