#!/usr/bin/env swift
// Generate legacy macOS Dock icons from the original artwork.
// Run: swift launcher/Design/generate-mac-icons.swift
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let design = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let assets = design.deletingLastPathComponent().appendingPathComponent("FluxMonitor/Assets.xcassets")
let source = CGImageSourceCreateWithURL(design.appendingPathComponent("FluxMonitor-original.png") as CFURL, nil)!
let artwork = CGImageSourceCreateImageAtIndex(source, 0, nil)!
let filenames: [(Int, String, String)] = [
    (16, "Mac-16.png", "icon_16x16.png"),
    (32, "Mac-16@2x.png", "icon_16x16@2x.png"),
    (32, "Mac-32.png", "icon_32x32.png"),
    (64, "Mac-32@2x.png", "icon_32x32@2x.png"),
    (128, "Mac-128.png", "icon_128x128.png"),
    (256, "Mac-128@2x.png", "icon_128x128@2x.png"),
    (256, "Mac-256.png", "icon_256x256.png"),
    (512, "Mac-256@2x.png", "icon_256x256@2x.png"),
    (512, "Mac-512.png", "icon_512x512.png"),
    (1024, "App Store-512@2x.png", "icon_512x512@2x.png")
]
let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
for (size, appName, iconName) in filenames {
    // Render at 1024px and downsample: antialiasing remains consistent at 1x/2x.
    let master = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8,
                           bytesPerRow: 0, space: colorSpace,
                           bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    // Same centered 896px visible silhouette as NotiForward's legacy icon.
    let face = CGRect(x: 64, y: 64, width: 896, height: 896)
    master.addPath(CGPath(roundedRect: face, cornerWidth: 200, cornerHeight: 200, transform: nil))
    master.clip()
    master.interpolationQuality = .high
    master.draw(artwork, in: face)
    let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                            bytesPerRow: 0, space: colorSpace,
                            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    context.interpolationQuality = .high
    context.draw(master.makeImage()!, in: CGRect(x: 0, y: 0, width: size, height: size))
    let image = context.makeImage()!
    for path in ["AppIcon.appiconset/\(appName)", "Icon.iconset/\(iconName)"] {
        let dest = CGImageDestinationCreateWithURL(assets.appendingPathComponent(path) as CFURL,
                                                    UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(dest, image, nil)
        precondition(CGImageDestinationFinalize(dest), "Could not write \(path)")
    }
}
