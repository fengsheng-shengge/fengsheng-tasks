# -*- coding: utf-8 -*-
"""抓取官方全文并核对末条条号（仅本地核对用，不产出业务文件）"""
import re, subprocess, sys

CN = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9}
U = {'十':10,'百':100,'千':1000}

def c2i(s):
    s = s.strip()
    if s.isdigit():
        return int(s)
    tot = num = 0
    for ch in s:
        if ch in CN:
            num = CN[ch]
        elif ch in U:
            if num == 0:
                num = 1
            tot += num * U[ch]
            num = 0
        else:
            return None
    return tot + num

def fetch(url, path):
    subprocess.run(['curl','-sSL','--http2','-m','40','-A',
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
                    '-o',path,url], check=False)
    raw = open(path,'rb').read()
    for enc in ('utf-8','gb18030'):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode('utf-8','ignore')

def strip(html):
    html = re.sub(r'(?is)<(script|style).*?</\1>',' ',html)
    txt = re.sub(r'(?s)<[^>]+>',' ',html)
    txt = txt.replace('&nbsp;',' ').replace('&amp;','&').replace('&lt;','<').replace('&gt;','>')
    txt = txt.replace('&#12288;',' ').replace('　',' ')
    return re.sub(r'[ \t]+',' ',txt)

def report(tag, url, path):
    html = fetch(url, path)
    txt = strip(html)
    arts = [c2i(m) for m in re.findall(r'第([一二三四五六七八九十百千零〇\d]+)条', txt)]
    arts = [a for a in arts if a]
    tail = re.sub(r'\s+',' ', txt[-700:])
    print('=====', tag)
    print('URL:', url)
    print('bytes:', len(html), 'max_article:', max(arts) if arts else None,
          'distinct:', len(set(arts)) if arts else 0)
    print('TAIL:', tail)
    print()

if __name__ == '__main__':
    for i in range(1, len(sys.argv), 3):
        report(sys.argv[i], sys.argv[i+1], sys.argv[i+2])
