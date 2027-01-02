"""Generate the localized blog index, articles and guide navigation."""
from argparse import ArgumentParser
from html import escape
from pathlib import Path
import json, re
from build import BASE, ROOT, LANGS, Parsed, canonical_path, guides_path, share_icon_alt
from blog_content import ARTICLES, POST, BLOG_SEO, ARTICLE_SEO

def blog_path(loc, slug=''):
    return '/blog/'+('zh-hans' if loc=='zh' else loc)+'/'+(slug+'/' if slug else '')

def nav_link(loc, cls=''):
    return f'<a href="{blog_path(loc)}"{cls}>{escape(POST[loc][0])}</a>'

def nav(loc, slug, available):
    guide=(ROOT/guides_path(loc).lstrip('/')/'index.html').read_text()
    header=guide.split('<body class="flux-guide">',1)[1].split('</header>',1)[0]+'</header>'
    header=re.sub(r'<a class="guide-current" href="([^"]+)">',r'<a href="\1">',header)
    header=re.sub(r'<a href="/blog/[^"]+"(?: [^>]*)?>[^<]*</a>', '',header)
    header=header.replace('<details class="guide-language">',nav_link(loc,' class="guide-current" aria-current="page"')+'<details class="guide-language">')
    # Keep native language picker on corresponding blog page, not guide/home.
    for other, (tag, label, path) in LANGS.items():
        header=header.replace(f'<li><a href="{guides_path(other)}"',f'<li><a href="{blog_path(other, slug if other in available else "")}"')
    # Preserve the reader's language on product/feature/download links.
    home=canonical_path(loc)
    header=header.replace('href="/"',f'href="{home}"').replace('href="/#features"',f'href="{home}#features"').replace('href="/#download"',f'href="{home}#download"')
    return header

def download_cta(loc):
    """Use the generated homepage's localized product copy, exact links and official badges."""
    home=(ROOT/LANGS[loc][2].lstrip('/')/'index.html').read_text()
    d=next(row for row in Parsed(home).tags if row[1].get('id')=='download')
    fragment=home[d[3]:d[4]]
    tags=Parsed(fragment).tags
    def inner(t, rows):
        r=next(row for row in rows if row[0]==t)
        return fragment[r[3]:r[4]].strip()
    header=inner('h2',tags)
    lead=inner('p',tags)
    output=f'<section class="blog-download" aria-labelledby="blog-download-heading"><h2 id="blog-download-heading">{header}</h2><p>{lead}</p><div class="blog-download-grid">'
    for card in (row for row in tags if row[1].get('class','').startswith('download-card ')):
        rows=[r for r in tags if card[3]<=r[2]<card[4]]
        output+=f'<div class="blog-download-card"><h3>{inner("h3",rows)}</h3><p>{inner("p",rows)}</p><div class="blog-download-actions">'
        for t,attrs,x,y,z,w in rows:
            if t!='a': continue
            cls=attrs.get('class','')
            if not ('btn' in cls or 'app-store-badge' in cls): continue
            href=escape(attrs['href'],quote=True)
            if 'app-store-badge' in cls:
                image=next(r for r in rows if r[0]=='img' and y<=r[2]<z)
                img=image[1]
                output+=f'<a class="blog-badge" href="{href}"><img src="{escape(img["src"],quote=True)}" alt="{escape(img["alt"],quote=True)}"></a>'
            else:
                output+=f'<a class="blog-download-button" href="{href}">{fragment[y:z].strip()}</a>'
        output+='</div>'
        commands=[fragment[r[3]:r[4]].strip() for r in rows if r[1].get('class')=='command']
        for cmd in commands: output+=f'<code class="blog-command">{cmd}</code>'
        output+='</div>'
    return output+'</div></section>'

def page(loc, entry=None):
    article=entry is not None
    available=set(entry[2]) if article else set(LANGS)
    slug,date,tables=entry if article else ('','',POST)
    label, blog_title, blog_desc, article_title, lead, sections, guide_label, all_articles, long_summary = tables[loc]
    brand='浮光面板' if loc in ('zh','zh-hant') else 'Flux Monitor'
    url=BASE+blog_path(loc,slug)
    title=article_title if article else blog_title
    desc=ARTICLE_SEO.get(slug,{}).get(loc,lead) if article else BLOG_SEO[loc]
    search_title=f"{brand} | {article_title}" if article else f"{brand} | {label}"
    icon=BASE+'/public/share-app-icon.png'
    alt=share_icon_alt(loc)
    tag=LANGS[loc][0]
    def meta(k,v):
        return f'<meta {("property" if k.startswith(("og:","article:")) else "name")}="{escape(k)}" content="{escape(v,quote=True)}">'
    links='\n'.join(f'<link rel="alternate" hreflang="{t}" href="{BASE+blog_path(l,slug)}">' for l,(t,_,_) in LANGS.items() if l in available)
    links+=f'\n<link rel="alternate" hreflang="x-default" href="{BASE+blog_path("en",slug)}">'
    og_locales={'en':'en_US','zh':'zh_CN','zh-hant':'zh_TW','de':'de_DE','es':'es_ES','fr':'fr_FR','it':'it_IT','ja':'ja_JP','ko':'ko_KR'}
    metadata={'description':desc,'og:type':'article' if article else 'website','og:site_name':brand,'og:title':search_title,'og:description':desc,'og:url':url,'og:image':icon,'og:image:secure_url':icon,'og:image:type':'image/png','og:image:width':'512','og:image:height':'512','og:image:alt':alt,'og:locale':og_locales[loc],'twitter:card':'summary','twitter:title':search_title,'twitter:description':desc,'twitter:image':icon,'twitter:image:alt':alt}
    if article: metadata['article:published_time']=date
    # The articles are published under the visible product brand, not an invented individual byline.
    publisher={'@type':'Organization','name':brand,'url':BASE+canonical_path(loc),'logo':{'@type':'ImageObject','url':icon,'width':512,'height':512}}
    blog_url=BASE+blog_path(loc)
    page_id=url+('#article' if article else '#blog')
    blog_id=blog_url+'#blog'
    main={'@type':'BlogPosting' if article else 'Blog','@id':page_id,'name':title,'description':desc,'url':url,'inLanguage':tag,'image':{'@type':'ImageObject','url':icon,'width':512,'height':512},'publisher':publisher}
    if article:
        main.update(headline=article_title,datePublished=date,mainEntityOfPage={'@type':'WebPage','@id':url},author=publisher,isPartOf={'@type':'Blog','@id':blog_id,'url':blog_url,'name':blog_title})
    else:
        main['blogPost']=[{'@id':BASE+blog_path(loc,item_slug)+'#article'} for item_slug,_,copy in sorted(ARTICLES,key=lambda a:(a[1],a[0]),reverse=True) if loc in copy]
    trail=[(brand,BASE+canonical_path(loc)),(label,blog_url)]
    if article: trail.append((article_title,url))
    breadcrumb={'@type':'BreadcrumbList','@id':url+'#breadcrumbs','itemListElement':[{'@type':'ListItem','position':n,'name':text,'item':href} for n,(text,href) in enumerate(trail,1)]}
    structured={'@context':'https://schema.org','@graph':[main,breadcrumb]}
    locale_meta='\n'.join(meta('og:locale:alternate',value) for key,value in og_locales.items() if key!=loc and key in available)
    if article:
        body=f'<div class="blog-overline"><a href="{blog_path(loc)}">{escape(all_articles)}</a><time datetime="{date}">{date}</time></div><h1>{escape(article_title)}</h1><p class="blog-lead">{escape(lead)}</p><article class="blog-article">'
        for heading, paragraph in sections:
            body+=f'<section><h2>{escape(heading)}</h2><p>{escape(paragraph)}</p></section>'
        body+=f'<aside class="blog-next"><a href="{guides_path(loc)}find-process-using-port/">{escape(guide_label)} <span aria-hidden="true">→</span></a></aside>{download_cta(loc)}</article>'
    else:
        body=f'<h1>{escape(label)}</h1><p class="blog-lead">{escape(blog_desc)}</p>'
        for item_slug,item_date,copy in sorted(ARTICLES,key=lambda a:(a[1],a[0]),reverse=True):
            if loc not in copy: continue
            _,_,_,item_title,item_lead,*_,item_summary=copy[loc]
            item_url=blog_path(loc,item_slug)
            body+=f'<article class="blog-card"><time datetime="{item_date}">{item_date}</time><h2><a href="{item_url}">{escape(item_title)}</a></h2><p class="blog-summary">{escape(item_summary)}</p></article>'

    footer=f'<footer class="guide-footer"><div class="guide-footer-inner"><a href="{canonical_path(loc)}"><img src="/public/logo.png" width="28" height="28" alt="">{brand}</a><a href="{blog_path(loc)}">{escape(label)}</a></div></footer>'
    return f"""<!doctype html>
<html lang="{tag}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(search_title)}</title>
<link rel="canonical" href="{url}">
{links}
{chr(10).join(meta(k,v) for k,v in metadata.items())}
{locale_meta}
<link rel="image_src" href="{icon}">
<link rel="icon" href="/public/logo.png">
<link rel="stylesheet" href="/guides/brand.css">
<link rel="stylesheet" href="/guides/guide.css">
<link rel="stylesheet" href="/blog/site.css?v=20270101-blog-layout2">
<link rel="stylesheet" href="/language-menu.css?v=20261231"><script src="/language-menu.js?v=20261231b" defer></script>
<script type="application/ld+json">{json.dumps(structured,ensure_ascii=False).replace('<',chr(92)+'u003c')}</script>
</head>
<body class="flux-guide">{nav(loc,slug,available)}
<main class="blog-shell {"blog-detail" if article else "blog-list"}">{body}</main>
{footer}
</body>
</html>
"""

def files():
    assert len({slug for slug,_,_ in ARTICLES})==len(ARTICLES)
    for slug,date,copy in ARTICLES:
        assert set(copy)<=set(LANGS) and "en" in copy,(slug,set(copy))
        for loc,row in copy.items():
            summary=row[8]
            if loc in ('zh','zh-hant'): assert len(re.findall(r'[\u3400-\u9fff]',summary))>=200,(slug,loc)
            elif loc in ('ja','ko'): assert len(summary)>=350,(slug,loc)
            else: assert len(summary.split())>=150,(slug,loc)
            assert summary!=row[4],(slug,loc)
    for loc in LANGS:
        yield ROOT/blog_path(loc).lstrip('/')/'index.html',page(loc)
        for entry in ARTICLES:
            if loc not in entry[2]: continue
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
    print(f'Blog: {len(LANGS)} localized indices and {sum(len(a[2]) for a in ARTICLES)} localized article pages synchronized.')

if __name__=='__main__': main()
