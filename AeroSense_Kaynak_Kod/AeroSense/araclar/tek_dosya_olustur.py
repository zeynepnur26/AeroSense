# Tek dosyalık AeroSense.html üretir (CSS ve JS satır içine alınır)
import re, sys, pathlib
web = pathlib.Path(sys.argv[1]); out = pathlib.Path(sys.argv[2])
h = (web / 'index.html').read_text(encoding='utf-8')
h = h.replace('<link rel="stylesheet" href="assets/style.css">', '<style>\n' + (web / 'assets/style.css').read_text(encoding='utf-8') + '</style>')
def js(m):
    return '<script>\n' + (web / m.group(1)).read_text(encoding='utf-8') + '</script>'
h = re.sub(r'<script src="(assets/[a-z]+\.js)"></script>', js, h)
out.write_text(h, encoding='utf-8'); print(out, len(h))
