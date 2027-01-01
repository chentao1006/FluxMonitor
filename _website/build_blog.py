"""Generate the localized blog index, articles and guide navigation."""
from argparse import ArgumentParser
from html import escape
from pathlib import Path
import json, re
from build import BASE, ROOT, LANGS, canonical_path, guides_path, share_icon_alt
from blog_content import ARTICLES, POST

def blog_path(loc, slug=''):
    return '/blog/'+('zh-hans' if loc=='zh' else loc)+'/'+(slug+'/' if slug else '')

def nav_link(loc, cls=''):
    return f'<a href="{blog_path(loc)}"{cls}>{escape(POST[loc][0])}</a>'

def nav(loc, slug):
    guide=(ROOT/guides_path(loc).lstrip('/')/'index.html').read_text()
    header=guide.split('<body class="flux-guide">',1)[1].split('</header>',1)[0]+'</header>'
    header=re.sub(r'<a class="guide-current" href="([^"]+)">',r'<a href="\1">',header)
    header=re.sub(r'<a href="/blog/[^"]+"(?: [^>]*)?>[^<]*</a>', '',header)
    header=header.replace('<details class="guide-language">',nav_link(loc,' class="guide-current" aria-current="page"')+'<details class="guide-language">')
    # Keep native language picker on corresponding blog page, not guide/home.
    for other, (tag, label, path) in LANGS.items():
        header=header.replace(f'<li><a href="{guides_path(other)}"',f'<li><a href="{blog_path(other, slug)}"')
    return header

def page(loc, entry=None):
    article=entry is not None
    slug,date,tables=entry if article else ('','',POST)
    label, blog_title, blog_desc, article_title, lead, sections, guide_label, all_articles = tables[loc]
    brand='浮光面板' if loc in ('zh','zh-hant') else 'Flux Monitor'
    url=BASE+blog_path(loc,slug)
    title=article_title if article else blog_title
    desc=lead if article else blog_desc
    icon=BASE+'/public/share-app-icon.png'
    alt=share_icon_alt(loc)
    tag=LANGS[loc][0]
    def meta(k,v):
        return f'<meta {("property" if k.startswith(("og:","article:")) else "name")}="{escape(k)}" content="{escape(v,quote=True)}">'
    links='\n'.join(f'<link rel="alternate" hreflang="{t}" href="{BASE+blog_path(l,slug)}">' for l,(t,_,_) in LANGS.items())
    links+=f'\n<link rel="alternate" hreflang="x-default" href="{BASE+blog_path("en",slug)}">'
    metadata={'description':desc,'og:type':'article' if article else 'website','og:site_name':brand,'og:title':title,'og:description':desc,'og:url':url,'og:image':icon,'og:image:secure_url':icon,'og:image:type':'image/png','og:image:width':'512','og:image:height':'512','og:image:alt':alt,'twitter:card':'summary','twitter:title':title,'twitter:description':desc,'twitter:image':icon,'twitter:image:alt':alt}
    if article: metadata['article:published_time']=date+'T00:00:00+08:00'
    structured={'@context':'https://schema.org','@type':'BlogPosting' if article else 'Blog','name':title,'description':desc,'url':url,'inLanguage':tag,'image':icon}
    if article: structured.update(headline=title,datePublished=date,mainEntityOfPage=url,author={'@type':'Organization','name':brand,'url':BASE+'/'})
    if article:
        body=f'<div class="blog-overline"><a href="{blog_path(loc)}">{escape(all_articles)}</a><time datetime="{date}">{date}</time></div><h1>{escape(article_title)}</h1><p class="blog-lead">{escape(lead)}</p><article class="blog-article">'
        for heading, paragraph in sections:
            body+=f'<section><h2>{escape(heading)}</h2><p>{escape(paragraph)}</p></section>'
        body+=f'<aside class="blog-next"><a href="{guides_path(loc)}find-process-using-port/">{escape(guide_label)} <span aria-hidden="true">→</span></a></aside></article>'
    else:
        body=f'<h1>{escape(blog_title)}</h1><p class="blog-lead">{escape(blog_desc)}</p>'
        for item_slug,item_date,copy in sorted(ARTICLES,key=lambda a:(a[1],a[0]),reverse=True):
            _,_,_,item_title,item_lead,*_=copy[loc]
            item_url=blog_path(loc,item_slug)
            body+=f'<article class="blog-card"><time datetime="{item_date}">{item_date}</time><h2><a href="{item_url}">{escape(item_title)}</a></h2><p>{escape(item_lead)}</p><a class="blog-read" aria-label="{escape(item_title,quote=True)}" href="{item_url}"><span aria-hidden="true">→</span></a></article>'

    footer=f'<footer class="guide-footer"><div class="guide-footer-inner"><a href="{canonical_path(loc)}"><img src="/public/logo.png" width="28" height="28" alt="">{brand}</a><a href="{blog_path(loc)}">{escape(label)}</a></div></footer>'
    return f"""<!doctype html>
<html lang="{tag}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)} | {brand}</title>
<link rel="canonical" href="{url}">
{links}
{chr(10).join(meta(k,v) for k,v in metadata.items())}
<link rel="icon" href="/public/logo.png">
<link rel="stylesheet" href="/guides/brand.css">
<link rel="stylesheet" href="/guides/guide.css">
<link rel="stylesheet" href="/blog/site.css">
<link rel="stylesheet" href="/language-menu.css?v=20261231"><script src="/language-menu.js?v=20261231b" defer></script>
<script type="application/ld+json">{json.dumps(structured,ensure_ascii=False).replace('<',chr(92)+'u003c')}</script>
</head>
<body class="flux-guide">{nav(loc,slug)}
<main class="blog-shell">{body}</main>
{footer}
</body>
</html>
"""

def files():
    assert len({slug for slug,_,_ in ARTICLES})==len(ARTICLES)
    for slug,date,copy in ARTICLES:
        assert set(copy)==set(LANGS),(slug,set(copy))
    for loc in LANGS:
        yield ROOT/blog_path(loc).lstrip('/')/'index.html',page(loc)
        for entry in ARTICLES:
            yield ROOT/blog_path(loc,entry[0]).lstrip('/')/'index.html',page(loc,entry)


def main():
    parser=ArgumentParser()
    parser.add_argument('--check',action='store_true')
    args=parser.parse_args()
    for path, content in files():
        if args.check:
            assert path.read_text()==content, path
        else:
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_text(content)
    print(f'Blog: {len(LANGS)} localized indices and {len(LANGS)*len(ARTICLES)} localized article pages synchronized.')

if __name__=='__main__': main()
