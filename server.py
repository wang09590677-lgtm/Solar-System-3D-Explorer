"""本地静态服务器（仅用于本地开发/双击运行，不对外网提供服务）。

⚠️ 必须用 **ThreadingHTTPServer**，不能用单线程的 TCPServer（2026-12-03 修）。

   Chrome 加载 ES module 图时会**并行**发起多个请求（同一 origin 最多 6 条连接）。
   单线程 server 一次只能处理一个请求：当它正在传 vendor/three.module.js（1.2 MB）时，
   其余请求全部堆在 listen backlog 里。Windows 的 backlog 默认只有 5，
   满了之后新 SYN 会被直接回 **RST** —— 浏览器看到的就是
   `net::ERR_CONNECTION_REFUSED`，表现为「加载失败：/src/xxx.js」，
   而且**时好时坏**（取决于文件大小与请求顺序），极难排查。

   实测症状：src/info/index.js 的 responseStatus = 0，
   同一次加载里其它 9 个资源都是 200。
"""
import http.server
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8791
Handler = http.server.SimpleHTTPRequestHandler


class H(Handler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *a):
        pass


class ThreadingServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    # 默认 5 太小；Chrome 一个 origin 最多 6 条并发连接，留出余量。
    request_queue_size = 64


with ThreadingServer(("", PORT), H) as httpd:
    print(f"serving on {PORT}")
    httpd.serve_forever()
