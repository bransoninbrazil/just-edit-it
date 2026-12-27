import AppKit
import CoreText
import Vision

// 用法：jei-helper ocr <图片>   识别文字，坐标为图片像素、左上角原点
//       jei-helper fonts        列出支持中文或英文的字体

struct Line: Encodable {
    let text: String
    let x, y, width, height, rotation: Double
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func output<T: Encodable>(_ value: T) throws {
    FileHandle.standardOutput.write(try JSONEncoder().encode(value))
}

func recognize(_ path: String) throws -> [Line] {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { fail("图片打不开") }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    // 实测自动检测语言比指定“中文优先”更准，葡语重音也不会丢。
    request.automaticallyDetectsLanguage = true
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image).perform([request])

    let width = Double(image.width)
    let height = Double(image.height)
    return (request.results ?? []).compactMap { item in
        guard let text = item.topCandidates(1).first?.string else { return nil }
        // Vision 用左下角原点的比例坐标，先换成像素。
        func point(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x * width, y: (1 - p.y) * height) }
        let topLeft = point(item.topLeft), topRight = point(item.topRight)
        let bottomLeft = point(item.bottomLeft), bottomRight = point(item.bottomRight)
        let lineWidth = hypot(topRight.x - topLeft.x, topRight.y - topLeft.y)
        let lineHeight = hypot(bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y)
        let centerX = (topLeft.x + topRight.x + bottomLeft.x + bottomRight.x) / 4
        let centerY = (topLeft.y + topRight.y + bottomLeft.y + bottomRight.y) / 4
        let angle = atan2(topRight.y - topLeft.y, topRight.x - topLeft.x) * 180 / .pi
        return Line(
            text: text,
            x: (centerX - lineWidth / 2).rounded(),
            y: (centerY - lineHeight / 2).rounded(),
            width: lineWidth.rounded(),
            height: lineHeight.rounded(),
            rotation: (angle * 10).rounded() / 10
        )
    }
}

func fonts() -> [String] {
    NSFontManager.shared.availableFontFamilies.filter { family in
        guard !family.hasPrefix("."), let font = NSFont(name: family, size: 12) ?? NSFontManager.shared.font(withFamily: family, traits: [], weight: 5, size: 12)
        else { return false }
        let characters = CTFontCopyCharacterSet(font) as CharacterSet
        return "Aa".unicodeScalars.allSatisfy(characters.contains) || "招牌".unicodeScalars.allSatisfy(characters.contains)
    }
}

let arguments = CommandLine.arguments
do {
    switch arguments.dropFirst().first {
    case "ocr" where arguments.count == 3: try output(try recognize(arguments[2]))
    case "fonts": try output(fonts())
    default: fail("用法：jei-helper ocr <图片> | fonts")
    }
} catch {
    fail(error.localizedDescription)
}
