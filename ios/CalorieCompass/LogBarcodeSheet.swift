import AVFoundation
import SwiftUI
import UIKit

struct BarcodeLookupSheet: View {
    let prefersCamera: Bool
    let onFound: (FoodSearchResult) -> Void
    let onCreateCustomFood: (String) -> Void
    let onQuickAdd: (String) -> Void
    let onScanLabel: (String?) -> Void
    let onDescribeWithAI: (String) -> Void
    @AppStorage(AIMealLoggingConsent.storageKey) private var aiConsent = AIMealLoggingConsent.undecided
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var barcode = ""
    @State private var isLoading = false
    @State private var permissionState = BarcodeCameraPermissionState.current
    @State private var isScannerVisible = false
    @State private var notFoundBarcode: String?
    @State private var message: String?

    private var fieldLayout: AnyLayout {
        dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: MacroMeshTokens.Space.xs))
            : AnyLayout(HStackLayout(spacing: MacroMeshTokens.Space.xs))
    }

    var body: some View {
        NavigationView {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let notFoundBarcode {
                        BarcodeNotFoundCard(barcode: notFoundBarcode) {
                            onScanLabel(notFoundBarcode)
                        }
                    }
                    // "Enter Barcode" is for typing, so the camera waits below the field.
                    if prefersCamera { scannerPermissionCard }
                    if let message {
                        Text(message)
                            .font(.mm(.caption))
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                    }
                    TextField(logTitle: "Barcode digits", text: $barcode)
                        .keyboardType(.numberPad)
                        .textFieldStyle(LogToolTextFieldStyle())
                        .accessibilityLabel("Barcode digits")
                    Button(action: lookup) {
                        if isLoading { ProgressView().tint(MacroMeshTokens.onAccent) } else { Text("Look up barcode") }
                    }
                    .buttonStyle(LogToolButtonStyle.primary)
                    .disabled(isLoading || !fallbackModel.canLookup)
                    if !prefersCamera && permissionState != .unavailable { scannerPermissionCard }
                    VStack(spacing: 10) {
                        fieldLayout {
                            Button("Create custom food") {
                                onCreateCustomFood(fallbackModel.normalizedBarcode)
                            }
                            .buttonStyle(LogToolButtonStyle.secondary)
                            Button("Quick add") {
                                onQuickAdd(fallbackModel.normalizedBarcode)
                            }
                            .buttonStyle(LogToolButtonStyle.secondary)
                        }
                        if notFoundBarcode == nil {
                            Button("Scan label") {
                                onScanLabel(fallbackModel.canLookup ? fallbackModel.normalizedBarcode : nil)
                            }
                            .buttonStyle(LogToolButtonStyle.secondary)
                        }
                        if aiConsent.canSend {
                            Button("Describe it") {
                                onDescribeWithAI(fallbackModel.normalizedBarcode)
                            }
                            .buttonStyle(LogToolButtonStyle.secondary)
                            .accessibilityLabel("Describe barcode item with AI")
                        }
                    }
                }
                .padding(MacroMeshTokens.margin)
            }
            .logToolSheetChrome(prefersCamera ? "Scan Barcode" : "Enter Barcode")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
            .onAppear {
                permissionState = .current
                // "Scan Barcode" already asked for the camera, so open it (or its permission prompt) right away.
                if prefersCamera && !isScannerVisible { handleCameraButton() }
            }
        }
    }

    private var fallbackModel: BarcodeLookupFallbackModel {
        BarcodeLookupFallbackModel(barcode: barcode)
    }

    @ViewBuilder
    private var scannerPermissionCard: some View {
        MMCard(padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                Text(permissionState.permissionCopy)
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                if permissionState.allowsScanning && isScannerVisible {
                    BarcodeScannerPreview { scannedCode in
                        barcode = BarcodeDigits.only(in: scannedCode)
                        isScannerVisible = false
                        lookup()
                    }
                    .frame(height: 220)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .accessibilityLabel("Live barcode scanner")
                }
                if permissionState == .denied {
                    Button("Open Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }
                    .buttonStyle(LogToolButtonStyle.secondary)
                } else if permissionState != .restricted && permissionState != .unavailable {
                    Button(permissionState.allowsScanning ? (isScannerVisible ? "Hide camera" : "Open camera") : "Allow camera") {
                        handleCameraButton()
                    }
                    .buttonStyle(LogToolButtonStyle.secondary)
                }
            }
        }
    }

    private func handleCameraButton() {
        permissionState = .current
        switch permissionState {
        case .authorized:
            isScannerVisible.toggle()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                DispatchQueue.main.async {
                    permissionState = granted ? .authorized : .denied
                    isScannerVisible = granted
                }
            }
        case .denied, .restricted, .unavailable:
            isScannerVisible = false
        }
    }

    private func lookup() {
        let digits = fallbackModel.normalizedBarcode
        guard fallbackModel.canLookup else { return }
        isLoading = true
        notFoundBarcode = nil
        BackendService.lookupBarcode(digits) { result in
            DispatchQueue.main.async {
                isLoading = false
                switch result {
                case .success(let response):
                    if let found = response.result {
                        onFound(found)
                        dismiss()
                    } else if BarcodeDigits.looksMistyped(digits) {
                        // Saving a label under a mistyped number would hide it from the next scan.
                        message = "That number has a typo in it. Check the digits under the barcode."
                        UIAccessibility.post(notification: .announcement, argument: message)
                    } else {
                        notFoundBarcode = digits
                        message = nil
                        UIAccessibility.post(notification: .announcement, argument: "Barcode not found. Scan the label to log it.")
                    }
                case .failure(let error):
                    let failure = RetryCopy.nonDestructiveFailure(action: "look up that barcode", error: error)
                    message = failure
                    Spoken.say(failure)
                }
            }
        }
    }
}

/// Shown when a scanned barcode isn't in the database: the label is the accurate next step.
private struct BarcodeNotFoundCard: View {
    let barcode: String
    let onSnapLabel: () -> Void

    var body: some View {
        MMCard(padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                Text("We don’t have barcode \(barcode) yet")
                    .font(.mm(.subheadline, .bold))
                    .foregroundStyle(MacroMeshTokens.textPrimary)
                Text("Scan the nutrition label and this barcode will work next time.")
                    .font(.mm(.footnote))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                Button(action: onSnapLabel) {
                    Text("Scan label")
                }
                .buttonStyle(LogToolButtonStyle.primary)
                .accessibilityIdentifier("barcode-not-found-snap-label")
            }
        }
    }
}

struct BarcodeScannerPreview: UIViewControllerRepresentable {
    let onCode: (String) -> Void

    func makeUIViewController(context: Context) -> BarcodeScannerViewController {
        BarcodeScannerViewController(onCode: onCode)
    }

    func updateUIViewController(_ uiViewController: BarcodeScannerViewController, context: Context) {}
}

final class BarcodeScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let session = AVCaptureSession()
    private let onCode: (String) -> Void
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var didScan = false

    init(onCode: @escaping (String) -> Void) {
        self.onCode = onCode
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        return nil
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black
        configureSession()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if session.isRunning {
            session.stopRunning()
        }
    }

    private func configureSession() {
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            addStatusLabel("Camera unavailable")
            return
        }

        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else {
            addStatusLabel("Barcode scanner unavailable")
            return
        }

        session.beginConfiguration()
        session.addInput(input)
        session.addOutput(output)
        // Food packages use UPC and EAN. A QR or shipping code can't be looked up, so don't stop on one.
        let supportedTypes: [AVMetadataObject.ObjectType] = [.ean8, .ean13, .upce]
        output.metadataObjectTypes = supportedTypes.filter { output.availableMetadataObjectTypes.contains($0) }
        output.setMetadataObjectsDelegate(self, queue: DispatchQueue(label: "macromesh.barcode-scanner"))
        session.commitConfiguration()

        let previewLayer = AVCaptureVideoPreviewLayer(session: session)
        previewLayer.videoGravity = .resizeAspectFill
        previewLayer.frame = view.bounds
        view.layer.insertSublayer(previewLayer, at: 0)
        self.previewLayer = previewLayer

        DispatchQueue.global(qos: .userInitiated).async {
            self.session.startRunning()
        }
    }

    private func addStatusLabel(_ text: String) {
        let label = UILabel()
        label.text = text
        label.textColor = .white
        label.font = .preferredFont(forTextStyle: .headline)
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -16)
        ])
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard !didScan,
              let object = metadataObjects.compactMap({ $0 as? AVMetadataMachineReadableCodeObject }).first,
              let value = object.stringValue,
              !value.isEmpty else {
            return
        }
        didScan = true
        DispatchQueue.main.async {
            self.onCode(value)
        }
    }
}
