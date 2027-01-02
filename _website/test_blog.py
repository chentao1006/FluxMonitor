from urllib.parse import urlsplit
from html import unescape
import json,re,struct
from xml.etree import ElementTree
from build import ROOT,BASE,LANGS,Parsed,canonical_path,guides_path
from build_blog import blog_path,download_cta
from blog_content import ARTICLES, POST, BLOG_SEO, ARTICLE_SEO
urls={e.text for e in ElementTree.parse(ROOT/'sitemap.xml').findall('.//{http://www.sitemaps.org/schemas/sitemap/0.9}loc')}
robots=(ROOT/'robots.txt').read_text()
assert 'Allow: /' in robots and f'Sitemap: {BASE}/sitemap.xml' in robots and 'Disallow:' not in robots
icon=BASE+'/public/share-app-icon.png'
raw_icon=(ROOT/'public/share-app-icon.png').read_bytes()
assert raw_icon[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',raw_icon[16:24])==(512,512)
locale_values={'en':'en_US','zh':'zh_CN','zh-hant':'zh_TW','de':'de_DE','es':'es_ES','fr':'fr_FR','it':'it_IT','ja':'ja_JP','ko':'ko_KR'}
assert {v for v in urls if '/blog/' in v}=={BASE+blog_path(l,slug) for l in LANGS for slug in ('',*(a[0] for a in ARTICLES if l in a[2]))}
def audit_seo(loc,slug,s):
    tags=Parsed(s).tags
    tag=LANGS[loc][0]
    brand='浮光面板' if loc in ('zh','zh-hant') else 'Flux Monitor'
    url=BASE+blog_path(loc,slug)
    article=next((entry for entry in ARTICLES if entry[0]==slug),None)
    row=article[2][loc] if article else POST[loc]
    desc=ARTICLE_SEO.get(slug,{}).get(loc,row[4]) if article else BLOG_SEO[loc]
    title=f'{brand} | '+(row[3] if article else row[0])
    assert [unescape(s[y:z]) for t,a,x,y,z,w in tags if t=='title']==[title]
    def meta(key):
        return [a['content'] for t,a,*_ in tags if t=='meta' and (a.get('name')==key or a.get('property')==key)]
    for key,value in {'description':desc,'og:title':title,'og:description':desc,'og:url':url,'og:site_name':brand,'og:type':'article' if article else 'website','og:locale':locale_values[loc],'og:image':icon,'og:image:secure_url':icon,'og:image:width':'512','og:image:height':'512','og:image:type':'image/png','twitter:card':'summary','twitter:title':title,'twitter:description':desc,'twitter:image':icon}.items():
        assert meta(key)==[value],(loc,slug,key,meta(key))
    assert desc and desc!=row[8] and len(desc)<220
    assert meta('og:image:alt')==meta('twitter:image:alt') and meta('og:image:alt')[0]
    assert set(meta('og:locale:alternate'))=={locale_values[l] for l in (article[2] if article else LANGS) if l!=loc}
    assert [a['href'] for t,a,*_ in tags if a.get('rel')=='image_src']==[icon]
    assert not any('noindex' in v.lower() for v in meta('robots'))
    graph=[json.loads(s[y:z]) for t,a,x,y,z,w in tags if t=='script' and a.get('type')=='application/ld+json'][0]
    assert graph['@context']=='https://schema.org'
    main,crumb=graph['@graph']
    assert main['@type']==('BlogPosting' if article else 'Blog') and main['url']==url and main['inLanguage']==tag and main['description']==desc
    assert main['image']['url']==icon and main['publisher']['name']==brand
    assert crumb['@type']=='BreadcrumbList'
    expected=[(brand,BASE+canonical_path(loc)),(row[0],BASE+blog_path(loc))]
    if article:
        expected.append((row[3],url))
        assert main['headline']==row[3] and main['datePublished']==article[1]
        assert main['author']['name']==brand and main['author']['url']==BASE+canonical_path(loc)
        assert main['mainEntityOfPage']['@id']==url and main['isPartOf']['url']==BASE+blog_path(loc)
        assert meta('article:published_time')==[article[1]]
        assert any(a.get('datetime')==article[1] for t,a,*_ in tags if t=='time')
    else:
        assert main['blogPost']==[{'@id':BASE+blog_path(loc,item_slug)+'#article'} for item_slug,_,copy in sorted(ARTICLES,key=lambda a:(a[1],a[0]),reverse=True) if loc in copy]
    assert [(item['name'],item['item']) for item in crumb['itemListElement']]==expected
    assert [item['position'] for item in crumb['itemListElement']]==list(range(1,len(expected)+1))

for loc,(tag,_,home) in LANGS.items():
    assert f'href="{blog_path(loc)}"' in (ROOT/home.lstrip('/')/'index.html').read_text()
    for p in (ROOT/guides_path(loc).lstrip('/')).rglob('index.html'):
        assert f'href="{blog_path(loc)}"' in p.read_text(),p
    for slug in ('',*(a[0] for a in ARTICLES if loc in a[2])):
        path=blog_path(loc,slug)
        s=(ROOT/path.lstrip('/')/'index.html').read_text()
        tags=Parsed(s).tags
        audit_seo(loc,slug,s)
        assert [a.get('lang') for t,a,*_ in tags if t=='html']==[tag]
        assert [a['href'] for t,a,*_ in tags if a.get('rel')=='canonical']==[BASE+path]
        assert BASE+path in urls
        assert {a['hreflang']:a['href'] for t,a,*_ in tags if a.get('rel')=='alternate'}=={v[0]:BASE+blog_path(l,slug) for l,v in LANGS.items() if not slug or l in next(a[2] for a in ARTICLES if a[0]==slug)}|{'x-default':BASE+blog_path('en',slug)}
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
                if loc not in copy: continue
                assert f'<p class="blog-summary">{escape(copy[loc][8])}</p>' in s
print(f'Blog navigation, article assets, canonical/hreflang and sitemap verified in {len(LANGS)} locales.')
