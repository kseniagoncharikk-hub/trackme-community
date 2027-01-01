"""Builds the folder to upload. Usage: pack.py <public address> <output folder, must not exist> [https://t.me/bot/app]"""
import shutil, sys
from pathlib import Path
url, out = sys.argv[1].rstrip('/') + '/', Path(sys.argv[2]); src = Path(__file__).parent.parent
shutil.copytree(src, out, ignore=shutil.ignore_patterns('tools', 'README.md', '*.test.js'))
page = (out / 'index.html').read_text()
robots = '<meta name="robots" content="noindex">\n'
assert robots in page
card = {'og:type': 'website', 'og:url': url, 'og:title': 'Загляни под ёлку', 'og:description': 'Кажется, это тебе)', 'og:image': url + 'art/og.jpg', 'og:image:width': '1200', 'og:image:height': '630', 'og:locale': 'ru_RU'}
tags = ''.join(f'<meta property="{k}" content="{v}">\n' for k, v in card.items()) + '<meta name="twitter:card" content="summary_large_image">\n'
if len(sys.argv) > 3: tags += f'<meta name="gift:telegram-app" content="{sys.argv[3]}">\n'
(out / 'index.html').write_text(page.replace(robots, tags))
