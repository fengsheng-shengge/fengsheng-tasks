import json,sys,re,urllib.request,ssl
ctx=ssl.create_default_context(); ctx.check_hostname=False; ctx.verify_mode=ssl.CERT_NONE
UA={'User-Agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'}
def text_of(url):
    try:
        r=urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=30,context=ctx)
        raw=r.read(); st=r.status
    except urllib.error.HTTPError as e:
        return '',e.code
    except Exception as e:
        return '',type(e).__name__+':'+str(e)[:60]
    t=''
    for enc in ('utf-8','gbk','gb18030'):
        try: t=raw.decode(enc); break
        except Exception: continue
    t=re.sub(r'(?is)<(script|style).*?</\1>',' ',t)
    t=re.sub(r'(?s)<[^>]+>',' ',t)
    t=re.sub(r'&nbsp;|&#160;',' ',t)
    return re.sub(r'\s+',' ',t),st
items=json.load(open(sys.argv[1]))
for it in items:
    txt,st=text_of(it['url'])
    nm=all(k in txt for k in it.get('name_keys',[]))
    ar=all(k in txt for k in it.get('art_keys',[]))
    print(('PASS' if (nm and ar) else 'FAIL'),it['id'],st,'len=%d'%len(txt),'name=%s'%nm,'art=%s'%ar,it['url'])
