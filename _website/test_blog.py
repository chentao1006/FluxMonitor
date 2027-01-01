from urllib.parse import urlsplit
from xml.etree import ElementTree
from build import ROOT,BASE,LANGS,Parsed,canonical_path,guides_path
from build_blog import blog_path
from blog_content import ARTICLES, POST
urls={e.text for e in ElementTree.parse(ROOT/'sitemap.xml').findall('.//{http://www.sitemaps.org/schemas/sitemap/0.9}loc')}
for loc,(tag,_,home) in LANGS.items():
    assert f'href="{blog_path(loc)}"' in (ROOT/home.lstrip('/')/'index.html').read_text()
    for p in (ROOT/guides_path(loc).lstrip('/')).rglob('index.html'):
        assert f'href="{blog_path(loc)}"' in p.read_text(),p
    for slug in ('',*(a[0] for a in ARTICLES)):
        path=blog_path(loc,slug)
        s=(ROOT/path.lstrip('/')/'index.html').read_text()
        tags=Parsed(s).tags
        assert [a.get('lang') for t,a,*_ in tags if t=='html']==[tag]
        assert [a['href'] for t,a,*_ in tags if a.get('rel')=='canonical']==[BASE+path]
        assert BASE+path in urls
        assert {a['hreflang']:a['href'] for t,a,*_ in tags if a.get('rel')=='alternate'}=={v[0]:BASE+blog_path(l,slug) for l,v in LANGS.items()}|{'x-default':BASE+blog_path('en',slug)}
        assert [a['content'] for t,a,*_ in tags if a.get('property')=='og:image']==[BASE+'/public/share-app-icon.png']
        for t,a,*_ in tags:
            for k in ('href','src'):
                link=a.get(k,'')
                if not link.startswith('/'): continue
                target=ROOT/urlsplit(link).path.lstrip('/')
                assert target.is_file() or (target/'index.html').is_file(),(path,link)
        assert len([1 for t,*_ in tags if t=='h1'])==1
print(f'Blog navigation, article assets, canonical/hreflang and sitemap verified in {len(LANGS)} locales.')
