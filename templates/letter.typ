// letter.typ - plain, single-column cover letter
// Reads letter-data.json from the same directory

#set page(paper: "us-letter", margin: 1in)
#set text(font: "Arial", size: 11pt, ligatures: false)
#set par(justify: false, leading: 0.65em)

#let letter = json("letter-data.json")

#set document(title: letter.name + " Cover Letter", author: letter.name)

#text(size: 14pt, weight: 700)[#letter.name]
#linebreak()
#letter.contactLine

#v(1em)
#letter.salutation

#v(0.7em)
#letter.paragraphs.join("\n\n")

#v(0.3em)
Sincerely,
#linebreak()
#letter.signature
