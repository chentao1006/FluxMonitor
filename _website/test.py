"""Verify every supported locale's raw HTML, links and sitemap."""
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree
import sys
sys.dont_write_bytecode=True
from build import BASE,DEFAULT,LANGS,Parsed,canonical_path,guides_path,ROOT,SHARE_COPY
paths={'/':DEFAULT,**{v[2]:k for k,v in LANGS.items()}}
alternates={v[0]:BASE+canonical_path(l) for l,v in LANGS.items()}|{'x-default':BASE+'/'}
assert {guides_path(l).split('/')[2] for l in LANGS}=={f.name for f in (ROOT/'guides').iterdir() if f.is_dir()}
titles={}; heads={}; descriptions={}
for path,loc in paths.items():
    f=ROOT/path.lstrip('/')/'index.html'; s=f.read_text()
    tags=Parsed(s).tags
    assert [a['lang'] for t,a,*_ in tags if t=='html']==[LANGS[loc][0]]
    h1=[s[y:z] for t,a,x,y,z,w in tags if t=='h1']
    assert len(h1)==1 and h1[0].strip()
    heads[loc]=h1[0].strip()
    titles[loc]=next(s[y:z] for t,a,x,y,z,w in tags if t=='title').strip()
    descriptions[loc]=next(a['content'] for t,a,*_ in tags if t=='meta' and a.get('name')=='description')
    assert [a['href'] for t,a,*_ in tags if a.get('rel')=='canonical']==[BASE+canonical_path(loc)]
    assert {a['hreflang']:a['href'] for t,a,*_ in tags if t=='link' and a.get('rel')=='alternate'}==alternates
    assert {a['hreflang']:a['href'] for t,a,*_ in tags if t=='a' and a.get('data-homepage-language')}=={v[0]:v[2] for v in LANGS.values()}
    footer=s.split('<footer',1)[1].split('</footer>',1)[0]
    assert 'data-homepage-language=' not in footer and 'href="/guides/' not in footer
    before=s.split('<main',1)[0] if '<main' in s else s.split('</nav>',1)[0]
    assert 'href="'+guides_path(loc)+'"' in before
    assert 'site-language' in before
    assert s.count('static.cloudflareinsights.com/beacon.min.js')==1
    metadata={a.get('property',a.get('name')):a.get('content') for t,a,*_ in tags if t=='meta'}
    assert (metadata['og:title'],metadata['og:description'])==SHARE_COPY[loc]
    assert metadata['og:image']==BASE+'/public/share-app-icon.png'
    assert metadata['twitter:card']=='summary' and metadata['og:image:width']==metadata['og:image:height']=='512'
    if BASE.startswith('https://flux.'):
        code={'zh':'zh-cn','zh-hant':'zh-tw'}.get(loc,loc)
        apple='/public/app-store-badge-'+code+'.svg'
        play='/public/'+('en-play-badge.png' if loc=='en' else 'google-play-'+code+'.png')
        for expected in (apple,play):
            assert len([a for t,a,*_ in tags if t=='img' and urlsplit(a.get('src','')).path==expected])==2,(loc,expected)
        slides=[r for r in tags if r[1].get('class')=='carousel-slide']
        thumbs=[r for r in tags if r[1].get('class')=='gallery-thumb']
        assert len(slides)==len(thumbs)==9
        for n,(t,a,x,y,z,w) in enumerate(thumbs,1):
            assert a['href'].endswith(f'{n:06d}.jpg') and '<span>' in s[y:z]
        assert any(a.get('href')=='#screenshots' for _,a,*_ in tags)

    for t,a,*_ in tags:
        for key in ('src','href'):
            val=a.get(key)
            if not val: continue
            if val.startswith('#'):
                fragment=val[1:]
                assert not fragment or any(at.get('id')==fragment for _,at,*_ in tags),(f,val)
                continue
            parsed=urlsplit(val)
            if parsed.netloc or parsed.scheme: continue
            assert val.startswith('/'),(f,val)
            target=ROOT/parsed.path.lstrip('/')
            assert target.is_file() or (target/'index.html').is_file(),(f,val)
    print(f'Static HTML checked: {BASE+path}')
assert all(len(set(data.values()))==len(LANGS) for data in (titles,heads,descriptions))
xml=ElementTree.parse(ROOT/'sitemap.xml')
urls=[el.text for el in xml.findall('.//{http://www.sitemaps.org/schemas/sitemap/0.9}loc')]
for key,(_,_,path) in LANGS.items():
    assert BASE+canonical_path(key) in urls
    assert (BASE+path in urls)==(key!=DEFAULT)
assert len(urls)==len(set(urls))
print('Unique localized homepage H1, title and description; reciprocal locale menu, locales match guides, canonical-only sitemap.')
