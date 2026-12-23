// NutritionLabelCamera.swift
// MacroMesh native iOS
//
// Live camera for nutrition labels (VisionKit DataScanner with a still-camera fallback) and
// on-device text recognition. Nothing here leaves the phone: no upload, no saved photo.

import AVFoundation
import SwiftUI
import UIKit
import Vision
import VisionKit

enum NutritionLabelOCR {
    /// Recognizes text in a photo on the device and returns each piece with its position.
    static func fragments(in image: UIImage) async -> [NutritionLabelTextFragment] {
        guard let cgImage = image.cgImage else { return [] }
        let orientation = CGImagePropertyOrientation(image.imageOrientation)
        return await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let request = VNRecognizeTextRequest()
                request.recognitionLevel = .accurate
                // Language correction "fixes" numbers into words; labels are mostly numbers.
                request.usesLanguageCorrection = false
                // Imported food keeps its own label. Asking for a language this iOS can't read fails the whole request.
                let supported = (try? request.supportedRecognitionLanguages()) ?? ["en-US"]
                request.recognitionLanguages = ["en-US", "fr-FR", "es-ES", "de-DE", "it-IT", "pt-BR"].filter(supported.contains)
                let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation, options: [:])
                do {
                    try handler.perform([request])
                    let fragments = (request.results ?? []).compactMap { observation -> NutritionLabelTextFragment? in
                        guard let text = observation.topCandidates(1).first?.string else { return nil }
                        return NutritionLabelTextFragment(text: text, box: observation.boundingBox)
                    }
                    continuation.resume(returning: fragments)
                } catch {
                    continuation.resume(returning: [])
                }
            }
        }
    }
}

extension CGImagePropertyOrientation {
    init(_ orientation: UIImage.Orientation) {
        switch orientation {
        case .up: self = .up
        case .down: self = .down
        case .left: self = .left
        case .right: self = .right
        case .upMirrored: self = .upMirrored
        case .downMirrored: self = .downMirrored
        case .leftMirrored: self = .leftMirrored
        case .rightMirrored: self = .rightMirrored
        @unknown default: self = .up
        }
    }
}

@MainActor
enum NutritionLabelCameraSupport {
    /// Live scanner with text highlighting (A12 or newer, camera allowed).
    static var supportsLiveScanner: Bool {
        DataScannerViewController.isSupported && DataScannerViewController.isAvailable
    }

    /// Any camera at all, for the still-photo fallback.
    static var hasCamera: Bool {
        UIImagePickerController.isSourceTypeAvailable(.camera)
    }

    static var cameraDenied: Bool {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        return status == .denied || status == .restricted
    }
}

/// Full-screen camera. Returns one still photo of the label, or nil when the person cancels.
struct NutritionLabelCameraScreen: View {
    let onCapture: (UIImage?) -> Void
    @State private var captureRequest = 0
    @State private var isCapturing = false

    var body: some View {
        Group {
            if NutritionLabelCameraSupport.supportsLiveScanner {
                ZStack(alignment: .bottom) {
                    LiveLabelScanner(captureRequest: captureRequest) { image in
                        isCapturing = false
                        onCapture(image)
                    }
                    .ignoresSafeArea()
                    VStack(spacing: MacroMeshTokens.Space.md) {
                        Text("Fit the whole Nutrition Facts panel in view")
                            .font(.mm(.subheadline, .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, MacroMeshTokens.Space.md)
                            .padding(.vertical, MacroMeshTokens.Space.xs)
                            .background(.black.opacity(0.55), in: Capsule())
                        HStack {
                            Button("Cancel") { onCapture(nil) }
                                .font(.mm(.body, .semibold))
                                .foregroundStyle(.white)
                                .frame(minWidth: 44, minHeight: 44)
                            Spacer()
                            Button {
                                guard !isCapturing else { return }
                                isCapturing = true
                                captureRequest += 1
                            } label: {
                                ZStack {
                                    Circle().stroke(.white, lineWidth: 4).frame(width: 74, height: 74)
                                    Circle().fill(.white).frame(width: 60, height: 60)
                                    if isCapturing { ProgressView().tint(.black) }
                                }
                            }
                            .accessibilityLabel("Capture nutrition label")
                            Spacer()
                            Color.clear.frame(width: 60, height: 44)
                        }
                        .padding(.horizontal, MacroMeshTokens.Space.xl)
                    }
                    .padding(.bottom, MacroMeshTokens.Space.xl)
                }
                .background(Color.black)
            } else {
                StillCameraPicker(onCapture: onCapture)
                    .ignoresSafeArea()
            }
        }
    }
}

/// VisionKit live text scanner. Highlights text as the camera finds it; the shutter takes a
/// full-resolution still that the accurate recognizer reads.
private struct LiveLabelScanner: UIViewControllerRepresentable {
    let captureRequest: Int
    let onCapture: (UIImage?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.text()],
            qualityLevel: .accurate,
            recognizesMultipleItems: true,
            isHighFrameRateTrackingEnabled: false,
            isPinchToZoomEnabled: true,
            isGuidanceEnabled: false,
            isHighlightingEnabled: true
        )
        Task { @MainActor in try? scanner.startScanning() }
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
        guard captureRequest != context.coordinator.lastCaptureRequest else { return }
        context.coordinator.lastCaptureRequest = captureRequest
        let onCapture = onCapture
        Task { @MainActor in
            let image = try? await scanner.capturePhoto()
            scanner.stopScanning()
            onCapture(image)
        }
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    final class Coordinator {
        var lastCaptureRequest = 0
    }
}

/// System camera for phones without the live scanner.
private struct StillCameraPicker: UIViewControllerRepresentable {
    let onCapture: (UIImage?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onCapture: onCapture) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraCaptureMode = .photo
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onCapture: (UIImage?) -> Void
        init(onCapture: @escaping (UIImage?) -> Void) { self.onCapture = onCapture }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onCapture(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onCapture(nil)
        }
    }
}
