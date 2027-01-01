from urllib.parse import urlsplit
from xml.etree import ElementTree
from build import ROOT,BASE,LANGS,Parsed,canonical_path,guides_path
from build_blog import blog_path,download_cta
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
        assert 'site.css?v=20270101-blog-layout2' in s
        assert f'href="{canonical_path(loc)}#download"' in s
        assert s.count('class="language-globe"')==1
        assert ('class="blog-shell blog-detail"' if slug else 'class="blog-shell blog-list"') in s
        if slug:
            assert s.index('class="blog-download"')>s.index('class="blog-next"')
            assert download_cta(loc)+'</article>' in s
            cta=download_cta(loc)
            assert 'FluxMonitor/releases/latest/download/FluxMonitor.dmg' in cta
            assert 'brew install --cask chentao1006/tap/flux-monitor' in cta
            assert 'https://apps.apple.com/app/flux-remote/id6761290185' in cta
            assert 'https://play.google.com/store/apps/details?id=com.ct106.flux_remote' in cta
            assert len([1 for t,a,*_ in Parsed(cta).tags if t=='img'])==2
            article=next(row for row in ARTICLES if row[0]==slug)[2][loc]
            assert article[8] not in s
            assert article[4]!=article[8]
        else:
            from html import escape
            assert f'<h1>{escape(POST[loc][0])}</h1>' in s
            assert 'class="blog-read"' not in s
            for _,_,copy in ARTICLES:
                assert f'<p class="blog-summary">{escape(copy[loc][8])}</p>' in s
print(f'Blog navigation, article assets, canonical/hreflang and sitemap verified in {len(LANGS)} locales.')
