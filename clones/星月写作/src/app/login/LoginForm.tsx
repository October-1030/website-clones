import styles from "./login.module.css";

const messages: Record<string, string> = {
  credentials: "账号或密码不正确，请检查后重试。",
  blocked: "尝试次数过多，请等待 15 分钟后再试。",
  invalid: "请输入账号和密码。",
  config: "登录保护尚未配置。",
};

export function LoginForm({ error }: { error?: string }) {
  return <form action="/api/auth/login" className={styles.form} method="post">
    <label>账号<input autoFocus autoCapitalize="none" autoComplete="username" autoCorrect="off" defaultValue={process.env.APP_USERNAME?.trim()} maxLength={100} name="username" required spellCheck={false} /></label>
    <label>密码<input autoCapitalize="none" autoComplete="current-password" autoCorrect="off" maxLength={200} name="password" required spellCheck={false} type="password" /></label>
    {error && <p className={styles.error} role="alert">{messages[error] || "登录失败，请重新输入。"}</p>}
    <button>进入创作空间</button>
  </form>;
}
