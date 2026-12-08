#let data = json("render-data.json")
#let show-headline = false // your current resume has none
#let grey = luma(110)

#set document(title: data.basics.name + " - Resume", author: data.basics.name)
#set page(paper: "a4", margin: (x: 0.35in, y: 0.3in))
#set text(font: ("Times New Roman", "Liberation Serif"), size: 10.5pt, lang: "en",
  ligatures: false, hyphenate: false)
#set par(leading: 0.55em, spacing: 0.55em)
#set list(indent: 0.7em, body-indent: 0.5em, spacing: 0.55em)
#show link: it => if type(it.dest) == str { underline(text(fill: rgb("#0b5394"), it)) } else { it }

#show heading.where(level: 1): it => block(width: 100%, below: 0.35em,
  align(center, text(size: 15pt, it.body)))
#show heading.where(level: 2): it => block(width: 100%, above: 0.85em, below: 0.5em,
  stroke: (bottom: 0.6pt), inset: (bottom: 2.5pt), text(size: 12pt, it.body))
#show heading.where(level: 3): set text(size: 10.7pt)
#show heading.where(level: 3): set block(above: 0.85em, below: 0.4em)

// "2025-09" -> "Sep 2025"; "2022" and "Present" pass through
#let months = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
#let date(s) = {
  let p = s.split("-")
  if p.len() < 2 { s } else { months.at(int(p.at(1)) - 1) + " " + p.at(0) }
}
#let range-of(a, b) = if a == b { date(a) } else { date(a) + " – " + date(b) }
#let dated(left, e) = heading(level: 3)[#left #h(1fr)
  #text(weight: "regular", style: "italic", fill: grey, range-of(e.start, e.end))]

// Header
#let portfolio = data.basics.links.find(l => l.label == "Portfolio")
#heading(level: 1, data.basics.name)
#align(center, {
  if show-headline and "headline" in data [#data.headline \ ]
  (
    data.basics.location,
    data.basics.phone,
    link("mailto:" + data.basics.email, data.basics.email),
    ..data.basics.links.filter(l => l.label != "Portfolio").map(l => link(l.url, l.label)),
  ).join[#h(0.7em)|#h(0.7em)]
})

#let extra = data.skills.find(g => g.group == "Additional")

// Leftover page height is shared between these gaps (0 when the page is full)
#let gap(weight) = v(weight * 1fr)

#let sections = (
  summary: () => [
    == Summary
    #data.summary
    #if portfolio != none [Portfolio: #link(portfolio.url, portfolio.url.replace("https://", ""))]
  ],
  skills: () => {
    heading(level: 2)[Skills]
    for g in data.skills.filter(g => g.group != "Additional") {
      let familiar = g.items.filter(i => "Familiar" in i.at("aliases", default: ()))
      let main = g.items.filter(i => i not in familiar).map(i => {
        // only AWS aliases are sub-services worth printing; others are synonyms
        if i.name == "AWS" and i.aliases.len() > 0 { "AWS (" + i.aliases.join(", ") + ")" } else { i.name }
      }).join(", ")
      let tail = if familiar.len() > 0 { " | Familiar with " + familiar.map(i => i.name).join(", ") }
      par[*#g.group:* #main#tail]
    }
  },
  experience: () => {
    heading(level: 2)[Experience]
    for (n, e) in data.experience.enumerate() {
      if n > 0 { gap(0.6) }
      dated([#e.title - #e.company], e)
      list(..e.bullets)
    }
  },
  projects: () => {
    heading(level: 2)[Projects]
    for (n, p) in data.projects.enumerate() {
      if n > 0 { gap(0.8) }
      let status = p.at("status", default: none)
      let url = p.at("url", default: none)
      dated([#p.name #if status != none {
        text(weight: "regular", if url != none { link(url, status) } else [(#status)])
      }], p)
      block(below: 0.45em, text(size: 9.4pt, style: "italic", fill: grey)[*Tech Stack:* #p.stack])
      list(..p.bullets.map(b => if type(b) == str { b } else { b.text }))
    }
  },
  education: () => {
    heading(level: 2)[Education]
    for e in data.education {
      heading(level: 3, e.degree)
      let label = if e.score.ends-with("%") { "Percentage" } else { "CGPA" }
      pad(left: 2.8em, text(fill: grey)[#e.institution | #range-of(e.start, e.end) | *#label:* #e.score])
    }
  },
)

// Lens order if compose provides it; anything missing is appended, never dropped
#let default-order = ("summary", "skills", "experience", "projects", "education")
#let wanted = data.at("sectionOrder", default: ()).filter(s => s in default-order)
#for (n, s) in (wanted + default-order.filter(s => s not in wanted)).enumerate() {
  if n > 0 { gap(1) }
  (sections.at(s))()
}

#if extra != none {
  v(0.5em)
  gap(0.3)
  [*Added Skills:* #extra.items.map(i => i.name).join(", ")]
}
