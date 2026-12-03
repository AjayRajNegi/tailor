// resume.typ - ATS-parseable single-column resume template
// Reads render-data.json from the same directory

#set page(paper: "us-letter", margin: 1in)
#set text(font: "Arial", size: 11pt, ligatures: false)
#set par(justify: false, leading: 0.65em)

#let render-data = json("render-data.json")

#let basics = render-data.basics
#let headline = render-data.headline
#let summary = render-data.summary
#let education = render-data.education
#let skills = render-data.skills
#let projects = render-data.projects
#let experience = render-data.experience
#let is-internship = render-data.isInternship

#set document(title: basics.name + " Resume", author: basics.name)

// Helper: section heading
#let section-heading(title) = [
  #set text(size: 13pt, weight: 700)
  #upper(title)
]

// Helper: contact line
#let contact-line(basics) = basics.email + " | " + basics.phone + " | " + basics.location + (if basics.links.len() > 0 { " | " + basics.links.map(l => l.label + ": " + l.url).join(" | ") } else { "" })

// Helper: skill group
#let skill-group(group) = {
  set par(spacing: 0.3em)
  group.group + ": " + group.items.map(s => s.name).join(", ")
}

// Helper: project entry - using content blocks with #() for expressions
#let project-entry(project) = [
  #set par(spacing: 0.5em)
  #strong(project.name) #h(1fr) #(project.start + " - " + project.end) "\n"
  #project.stack "\n"
  #project.bullets.map(b => "• " + b.text).join("\n")
]

// Helper: experience entry
#let experience-entry(exp) = [
  #set par(spacing: 0.5em)
  #strong(exp.title) #h(1fr) #(exp.start + " - " + exp.end) "\n"
  #strong(exp.company) "\n"
  #exp.bullets.map(b => "• " + b).join("\n")
]

// Helper: education entry
#let education-entry(edu) = [
  #set par(spacing: 0.3em)
  #strong(edu.institution) #h(1fr) #(edu.start + " - " + edu.end) "\n"
  #(edu.degree + (if edu.score != none { ", " + edu.score } else { "" }))
]

#let name = basics.name

// ===== DOCUMENT STARTS HERE =====

// Name
#set text(size: 18pt, weight: 700)
#v(0.2em)
#name

// Headline (for internship tone, uses JD role title)
#set text(size: 12pt, weight: 400)
#v(0.6em)
#headline

// Contact line
#contact-line(basics)

// Summary
#section-heading("Summary")
#summary

// Conditional section order based on internship tone
#if is-internship [
  #section-heading("Education")
  #education.map(education-entry).join("\n\n")
  #section-heading("Skills")
  #skills.map(skill-group).join("\n")
  #section-heading("Projects")
  #projects.map(project-entry).join("\n\n")
  #section-heading("Experience")
  #experience.map(experience-entry).join("\n\n")
] else [
  #section-heading("Skills")
  #skills.map(skill-group).join("\n")
  #section-heading("Projects")
  #projects.map(project-entry).join("\n\n")
  #section-heading("Experience")
  #experience.map(experience-entry).join("\n\n")
  #section-heading("Education")
  #education.map(education-entry).join("\n\n")
]
