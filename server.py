import sys

PORTS = [8000, 8001, 8002, 8080]  # Try these in order if one is in use

def make_handler(Handler):
    Handler.extensions_map = {
        '.manifest': 'text/cache-manifest',
        '.html': 'text/html',
        '.png': 'image/png',
        '.jpg': 'image/jpg',
        '.svg': 'image/svg+xml',
        '.css': 'text/css',
        '.js': 'application/x-javascript',
        '': 'application/octet-stream',
    }
    return Handler

if sys.version_info < (3, 0):
    import SimpleHTTPServer
    import SocketServer
    Handler = make_handler(SimpleHTTPServer.SimpleHTTPRequestHandler)
    socketserver_mod = SocketServer
else:
    import http.server
    import socketserver as socketserver_mod
    Handler = make_handler(http.server.SimpleHTTPRequestHandler)
httpd = None
for PORT in PORTS:
    try:
        httpd = socketserver_mod.TCPServer(("", PORT), Handler)
        print("Serving at http://localhost:" + str(PORT))
        httpd.serve_forever()
        break
    except OSError as e:
        if "Address already in use" in str(e) or e.errno == 48:
            print("Port", PORT, "in use, trying next...")
            continue
        raise
if httpd is None:
    print("Could not bind to any port. Try closing other servers or use: python3 server.py")
    sys.exit(1)
