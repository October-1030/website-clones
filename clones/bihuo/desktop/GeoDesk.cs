using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class GeoDesk : Form {
  readonly bool test;
  readonly string origin;
  readonly WebView2 view = new WebView2();
  readonly Label loading = new Label();
  Process server;

  [STAThread]
  static int Main(string[] args) {
    bool smoke = args.Length == 1 && args[0] == "--self-test";
    bool created;
    using (var singleton = new Mutex(true, "Local\\GeoDeskLocal" + (smoke ? "Test" : ""), out created)) {
      if (!created) {
        if (!smoke) MessageBox.Show("工作台已经启动，请切换到现有窗口。", "GEO 本机工作台");
        return 2;
      }
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Application.Run(new GeoDesk(smoke));
      return Environment.ExitCode;
    }
  }

  GeoDesk(bool smoke) {
    test = smoke;
    origin = "http://127.0.0.1:" + (test ? "3039" : "3036");
    Text = "GEO 本机工作台";
    MinimumSize = new Size(900, 640);
    Size = new Size(1450, 950);
    StartPosition = FormStartPosition.CenterScreen;
    if (test) { Opacity = 0; ShowInTaskbar = false; }
    loading.Text = "正在启动本机工作台…";
    loading.TextAlign = ContentAlignment.MiddleCenter;
    loading.Dock = DockStyle.Fill;
    loading.BackColor = Color.White;
    view.Dock = DockStyle.Fill;
    Controls.Add(view);
    Controls.Add(loading);
    loading.BringToFront();
    Shown += async delegate { await StartDesk(); };
    FormClosed += delegate {
      if (server != null) {
        try { if (!server.HasExited) server.Kill(); } catch (InvalidOperationException) {}
        server.Dispose();
      }
    };
  }

  async Task StartDesk() {
    try {
      string root = AppDomain.CurrentDomain.BaseDirectory;
      string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "GeoDeskLocal", test ? "Smoke" : "Workspace");
      int port = new Uri(origin).Port;
      var probe = new TcpListener(IPAddress.Loopback, port);
      try { probe.Start(); } finally { probe.Stop(); }
      var info = new ProcessStartInfo(Path.Combine(root, "node.exe"), "server.js") {
        WorkingDirectory = Path.Combine(root, "workspace"), UseShellExecute = false,
        CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden
      };
      info.EnvironmentVariables["PORT"] = port.ToString();
      info.EnvironmentVariables["HOSTNAME"] = "127.0.0.1";
      info.EnvironmentVariables["NODE_ENV"] = "production";
      info.EnvironmentVariables["NEXT_TELEMETRY_DISABLED"] = "1";
      info.EnvironmentVariables["MINIMAX_MODEL"] = "MiniMax-M3";
      server = Process.Start(info);
      var environment = await CoreWebView2Environment.CreateAsync(null, profile);
      await view.EnsureCoreWebView2Async(environment);
      view.CoreWebView2.Settings.AreDevToolsEnabled = false;
      view.CoreWebView2.Settings.AreHostObjectsAllowed = false;
      view.CoreWebView2.Settings.IsWebMessageEnabled = false;
      view.CoreWebView2.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) {
        e.Handled = true;
        Uri url;
        if (Uri.TryCreate(e.Uri, UriKind.Absolute, out url) && (url.Scheme == "https" || url.Scheme == "http")
            && !test && MessageBox.Show("在系统浏览器中打开此地址？\n" + url.AbsoluteUri, Text,
              MessageBoxButtons.YesNo) == DialogResult.Yes) {
          Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute = true });
        }
      };
      view.CoreWebView2.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e) {
        e.Cancel = !e.Uri.StartsWith(origin + "/", StringComparison.OrdinalIgnoreCase) && !e.Uri.StartsWith("blob:" + origin + "/", StringComparison.OrdinalIgnoreCase);
      };
      bool ready = false;
      for (int i = 0; i < 80 && !ready; i++) {
        if (server.HasExited) throw new Exception("本机服务启动失败。");
        try {
          var req = (HttpWebRequest) WebRequest.Create(origin + "/api/local-tools");
          req.Proxy = null;
          req.AllowAutoRedirect = false;
          req.Timeout = 600;
          using (var res = (HttpWebResponse)await req.GetResponseAsync()) { ready = res.StatusCode == HttpStatusCode.OK; }
        } catch (WebException) { ready = false; }
        if (!ready) await Task.Delay(200);
      }
      if (!ready || server.HasExited) throw new Exception("本机服务未能就绪。");
      view.CoreWebView2.Navigate(origin + "/#/desktop");
      await WaitFor("桌面助手与 MCP");
      loading.Visible = false;
      if (test) {
        string[,] pages = { { "media-account", "项目账号名册" }, { "publication-task", "批量排期" },
          { "collected-history", "批量添加与导入" }, { "performance", "导出当前筛选" }, { "dashboard", "流程步骤" } };
        for (int i = 0; i < pages.GetLength(0); i++) {
          view.CoreWebView2.Navigate(origin + "/#/" + pages[i, 0]);
          await WaitFor(pages[i, 1]);
          if (pages[i, 0] == "collected-history") {
            await WaitFor("手动创建");
            await view.ExecuteScriptAsync("Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '手动创建').click()");
            await WaitFor("手动创建题目");
            await WaitFor("加一行");
          }
        }
        File.WriteAllText(Path.Combine(root, "smoke.log"), "OK desktop accounts publications indexing analytics dashboard");
        Close();
      }
    } catch (Exception ex) {
      if (IsDisposed) return;
      Environment.ExitCode = 1;
      if (test) File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "smoke.log"), ex.ToString());
      else MessageBox.Show("无法启动，请确认 WebView2 已安装、程序已完整解压且 3036 端口空闲。\n" + ex.Message, Text);
      Close();
    }
  }

  async Task WaitFor(string label) {
    for (int i = 0; i < 90; i++) {
      await Task.Delay(180);
      if (await view.ExecuteScriptAsync("document.body && document.body.innerText.includes('" + label + "')") == "true") return;
    }
    throw new Exception("页面未就绪 " + label);
  }
}
