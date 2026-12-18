// On-device text recognition for images and scanned PDF pages, using Apple's Vision framework (macOS 13+).
// Nothing leaves the computer. Output imitates `pdftotext -layout`: one line per text row, with words placed
// at a column that matches their position on the page, so the same table / label readers work on it.
//
//   ocr <image> [<image> …]      pages are separated by a form feed (\f)
// Built on first use by server.js:  swiftc -O tools/ocr.swift -o tools/bin/ocr

import Foundation
import Vision
import AppKit

struct Piece { let text: String; let x: Double; let y: Double; let h: Double; let w: Double }

func recognise(_ path: String) -> [Piece] {
  guard let img = NSImage(contentsOfFile: path),
        let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    FileHandle.standardError.write("cannot open \(path)\n".data(using: .utf8)!)
    return []
  }
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.usesLanguageCorrection = false // keep numbers and codes exactly as printed
  req.recognitionLanguages = ["en-US"]
  let handler = VNImageRequestHandler(cgImage: cg, options: [:])
  try? handler.perform([req])
  var out: [Piece] = []
  for obs in req.results ?? [] {
    guard let cand = obs.topCandidates(1).first else { continue }
    let b = obs.boundingBox // normalised, origin bottom-left
    // table rules and box edges come through as | [ ] at the ends of words
    let text = cand.string.trimmingCharacters(in: CharacterSet(charactersIn: "|[]"))
      .trimmingCharacters(in: .whitespaces)
    if text.isEmpty { continue }
    out.append(Piece(text: text, x: Double(b.minX), y: 1 - Double(b.midY), h: Double(b.height), w: Double(b.width)))
  }
  return out
}

// Group pieces into rows (similar y), then lay each row out on a 160-column grid.
func layout(_ pieces: [Piece]) -> String {
  let sorted = pieces.sorted { $0.y < $1.y }
  var rows: [[Piece]] = []
  for p in sorted {
    if var last = rows.last, let ref = last.first, abs(ref.y - p.y) < max(ref.h, p.h) * 0.55 {
      last.append(p); rows[rows.count - 1] = last
    } else { rows.append([p]) }
  }
  let width = 160.0
  var lines: [String] = []
  for row in rows {
    var line = ""
    for p in row.sorted(by: { $0.x < $1.x }) {
      let col = Int((p.x * width).rounded())
      // at least two spaces between pieces, so the readers see separate columns
      let target = line.isEmpty ? col : max(col, line.count + 2)
      line += String(repeating: " ", count: target - line.count)
      line += p.text
    }
    lines.append(line)
  }
  return lines.joined(separator: "\n")
}

let paths = CommandLine.arguments.dropFirst()
if paths.isEmpty { FileHandle.standardError.write("usage: ocr <image>…\n".data(using: .utf8)!); exit(2) }
print(paths.map { layout(recognise($0)) }.joined(separator: "\n\u{0C}\n"))
