import AVFoundation
import ExpoModulesCore
import HaishinKit
import ImageIO
import RTMPHaishinKit
import UIKit
import WebKit

/// Kameranın bitrate'ini internete göre ayarlar (HaishinKit'in kendi algoritması) ve
/// saniyede bir gönderilen veri miktarını bildirir (ekrandaki 📶 değeri için).
final actor PenguBitRate: StreamBitRateStrategy {
  nonisolated let mamimumVideoBitRate: Int
  nonisolated let mamimumAudioBitRate: Int = 0
  private let inner: StreamVideoAdaptiveBitRateStrategy
  private let report: @Sendable (Int, Bool) -> Void

  init(max: Int, report: @Sendable @escaping (Int, Bool) -> Void) {
    mamimumVideoBitRate = max
    inner = StreamVideoAdaptiveBitRateStrategy(mamimumVideoBitrate: max)
    self.report = report
  }

  func adjustBitrate(_ event: NetworkMonitorEvent, stream: some StreamConvertible) async {
    switch event {
    case .status(let r): report(r.currentBytesOutPerSecond * 8, false)
    case .publishInsufficientBWOccured(let r): report(r.currentBytesOutPerSecond * 8, true)
    case .reset: break
    }
    await inner.adjustBitrate(event, stream: stream)
  }
}

/**
 * 📡 iPhone'dan yayın (Android'deki PenguLiveView.kt'nin karşılığı).
 * - Kamera görüntüsü aynı anda iki yere (0 = Twitch, 1 = Kick) gider; her biri kendi bitrate'ini internete göre ayarlar.
 * - Bağlantı koparsa yayıncı "Bitir"e basana kadar tekrar tekrar bağlanmayı dener.
 * - Logo, resim, donate bar ve ikinci kamera görüntünün üstüne eklenir (HaishinKit ScreenObject).
 * - Şarj azalınca / telefon ısınınca kare hızı sabitlenir (takılma ve ses kayması olmasın).
 */
final class PenguLiveView: ExpoView {
  let onStatus = EventDispatcher()
  let onStats = EventDispatcher()
  let onNotice = EventDispatcher()
  let onLevel = EventDispatcher()

  private static var factoryReady = false
  private let names = ["twitch", "kick"]
  private let multiCam = AVCaptureMultiCamSession.isMultiCamSupported

  // multiTrackAudioMixingEnabled: mikrofon (kanal 0) + uyarı sesleri (kanal 1) birlikte yayına gider
  private lazy var mixer = MediaMixer(captureSessionMode: multiCam ? .multi : .single, multiTrackAudioMixingEnabled: true)
  private lazy var alert: AlertAudio = {
    let a = AlertAudio(mixer: mixer)
    a.soundOn = { [weak self] id in
      // Sayfadan gelen mesaj ana iş parçacığında gelir
      MainActor.assumeIsolated { self?.overlays[id]?.sound ?? false }
    }
    a.onActive = { [weak self] in
      DispatchQueue.main.async { self?.webActiveUntil = CACurrentMediaTime() + 10 }
    }
    // Video uyarılar artık sayfada tuvale kopyalanıp yayına çiziliyor: yayıncıya uyarı göstermeye gerek yok
    a.onVideo = {}
    return a
  }()
  private let preview = MTHKView(frame: .zero)

  private var sessions: [(any Session)?] = [nil, nil]
  private var wanted = [false, false]
  private var urls = ["", ""]
  private var live = [false, false]
  private var sentBits = [0, 0]
  private var congested = [false, false]
  private var currentBitrate = [0, 0]

  private var running = false
  private var quality = "mid"
  private var presetBitrate = 3_000_000
  private var customBitrate = 0
  private var videoBitrate: Int { customBitrate > 0 ? customBitrate : presetBitrate }
  private var mainFront = false
  private var muted = false
  private var portrait = true
  private var fps: Float64 = 30
  private var ecoLevel = -1
  private var power: [String: Any] = [:]
  private var lowMode = false
  private var lowSince: Date?
  private var okSince: Date?
  private var statsTimer: Timer?
  private var webTimer: Timer?
  private var levelTimer: Timer?
  private let meter = MicMeter()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .black
    clipsToBounds = true
    preview.videoGravity = .resizeAspect
    addSubview(preview)
    UIDevice.current.isBatteryMonitoringEnabled = true
    NotificationCenter.default.addObserver(self, selector: #selector(orientationChanged), name: UIDevice.orientationDidChangeNotification, object: nil)
  }

  deinit {
    statsTimer?.invalidate()
    webTimer?.invalidate()
    levelTimer?.invalidate()
    NotificationCenter.default.removeObserver(self)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    // Ekran dönerken alan bir an çok küçülebilir: sıfır boyutlu görüntü çizilmesin (Metal çöker)
    let ok = bounds.width >= 8 && bounds.height >= 8
    preview.isHidden = !ok
    if ok { preview.frame = bounds }
    // 📱 Döndürme tuşu ekranı telefon dönmeden çevirebilir: telefonun değil ekranın yönüne göre ayarla
    if running && window != nil {
      let p = currentPortrait()
      if p != portrait {
        portrait = p
        Task {
          await applyOrientation()
          await applyOverlays()
        }
      }
    }
  }

  // Ekran açılınca kamerayı başlat, kapanınca her şeyi durdur.
  // Ekran düzeni değişirken (chat açılıp kapanınca vb.) görüntü bir an pencereden çıkıp geri gelebilir:
  // hemen kapatılırsa kamera yeniden açılırken donup kalıyordu. Kapatmadan önce biraz beklenir, geri gelirse iptal.
  private var tearDownTask: Task<Void, Never>?
  override func didMoveToWindow() {
    super.didMoveToWindow()
    let pending = tearDownTask
    pending?.cancel()
    tearDownTask = nil
    if window != nil {
      // Kapatma zaten başladıysa önce bitsin, sonra yeniden aç (ikisi aynı anda çalışınca kamera donuyordu)
      Task { [self] in
        await pending?.value
        if !running && window != nil { await setUp() }
      }
    } else {
      tearDownTask = Task { [self] in
        try? await Task.sleep(nanoseconds: 700_000_000)
        if Task.isCancelled || window != nil { return }
        await tearDown()
      }
    }
  }

  private func dims() -> (Int, Int) {
    let (w, h): (Int, Int) = quality == "low" ? (854, 480) : quality == "high" ? (1920, 1080) : (1280, 720)
    return portrait ? (h, w) : (w, h)
  }

  private func emit(_ i: Int, _ state: String, _ message: String = "") {
    onStatus(["platform": names[i], "state": state, "message": message, "lowMode": lowMode])
  }

  private var videoNoticeShown = false
  private var webActiveUntil: CFTimeInterval = 0
  private var slowNoticeShown = false

  private func notice(_ msg: String) {
    onNotice(["message": msg])
  }

  // ---- Kurulum ----
  private func setUp() async {
    guard !running else { return }
    running = true
    if !Self.factoryReady {
      Self.factoryReady = true
      await SessionBuilderFactory.shared.register(RTMPSessionFactory())
    }
    let audio = AVAudioSession.sharedInstance()
    try? audio.setCategory(.playAndRecord, mode: .videoRecording, options: [.defaultToSpeaker, .allowBluetooth])
    try? audio.setActive(true)

    // Görüntü birleştirme ekran kartında (GPU): işlemci ile birleştirme, telefon dönerken eski boyuttaki
    // kareyi yeni ekrana kopyalayıp çöküyordu (TestFlight çökme raporu: ScreenRendererByCPU.draw)
    await useGPURenderer()
    var vs = await mixer.videoMixerSettings
    vs.mode = .offscreen // logo / resim / ikinci kamera için ekran birleştirme
    await mixer.setVideoMixerSettings(vs)
    portrait = currentPortrait()
    await applyOrientation()
    await attachCameras()
    try? await mixer.attachAudio(AVCaptureDevice.default(for: .audio))
    await mixer.startRunning()
    await mixer.addOutput(preview)
    await mixer.addOutput(meter)
    await applyOverlays()

    statsTimer?.invalidate()
    statsTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      Task { @MainActor in self?.tick() }
    }
    // 🎙️ Ses dalgası: yayına giden sesin seviyesi (saniyede 8 kez)
    levelTimer?.invalidate()
    levelTimer = Timer.scheduledTimer(withTimeInterval: 0.125, repeats: true) { [weak self] _ in
      Task { @MainActor in
        guard let self else { return }
        self.onLevel(["v": Double(self.meter.take())])
      }
    }
  }

  private func tearDown() async {
    guard running else { return }
    running = false
    statsTimer?.invalidate(); statsTimer = nil
    webTimer?.invalidate(); webTimer = nil
    levelTimer?.invalidate(); levelTimer = nil
    await stop()
    await mixer.removeOutput(preview)
    await mixer.removeOutput(meter)
    await mixer.stopRunning()
    try? await mixer.attachAudio(nil)
    try? await mixer.attachVideo(nil, track: 0)
    try? await mixer.attachVideo(nil, track: 1)
    for (_, o) in overlays { o.web?.removeFromSuperview() }
    alert.clear()
  }

  private func camera(_ front: Bool) -> AVCaptureDevice? {
    AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back)
  }

  // Ana kamera: track 0 = arka, track 1 = ön. İkinci kamera açıksa ikisi birden bağlanır.
  private func attachCameras() async {
    let dual = overlays["cam"] != nil
    if multiCam {
      let needBack = !mainFront || dual
      let needFront = mainFront || dual
      try? await mixer.attachVideo(needBack ? camera(false) : nil, track: 0) { unit in unit.isVideoMirrored = false }
      let mirror = overlays["cam"]?.mirror ?? false
      // ⇋ Ayna: yayıncının ayarı (varsayılan: izleyiciler gerçek görüntüyü görür)
      try? await mixer.attachVideo(needFront ? camera(true) : nil, track: 1) { unit in unit.isVideoMirrored = mirror }
      var vs = await mixer.videoMixerSettings
      vs.mainTrack = mainFront ? 1 : 0
      await mixer.setVideoMixerSettings(vs)
    } else {
      // Tek kamera destekleyen telefonlarda kamerayı değiştir
      try? await mixer.attachVideo(camera(mainFront), track: 0) { unit in unit.isVideoMirrored = false }
    }
    if let cam = overlays["cam"] { await placeCam(cam) }
    try? await mixer.setFrameRate(fps)
  }

  // ---- Telefon yönü ----
  private func currentPortrait() -> Bool {
    let o = window?.windowScene?.interfaceOrientation ?? .portrait
    return o == .portrait || o == .portraitUpsideDown
  }

  @objc private func orientationChanged() {
    let p = currentPortrait()
    guard running, p != portrait else {
      if running { Task { await applyOrientation() } }
      return
    }
    portrait = p
    Task {
      await applyOrientation()
      await applyOverlays()
    }
  }

  private func applyOrientation() async {
    let o = window?.windowScene?.interfaceOrientation ?? .portrait
    let vo: AVCaptureVideoOrientation = {
      switch o {
      case .landscapeLeft: return .landscapeLeft
      case .landscapeRight: return .landscapeRight
      case .portraitUpsideDown: return .portraitUpsideDown
      default: return .portrait
      }
    }()
    let (w, h) = dims()
    let newSize = CGSize(width: w, height: h)
    if await screenSize() != newSize { await collapseOverlays() }
    await mixer.setVideoOrientation(vo)
    await setScreenSize(newSize)
    for i in 0..<2 {
      guard let s = sessions[i] else { continue }
      let st = await s.stream
      var v = await st.videoSettings
      v.videoSize = CGSize(width: w, height: h)
      try? await st.setVideoSettings(v)
    }
  }

  @ScreenActor
  private func enableGPU() async {
    await mixer.screen.isGPURendererEnabled = true
  }

  private func useGPURenderer() async {
    await enableGPU()
  }

  @ScreenActor
  private func screenSize() async -> CGSize {
    await mixer.screen.size
  }

  @ScreenActor
  private func setScreenSize(_ size: CGSize) async {
    await mixer.screen.size = size
    await mixer.screen.backgroundColor = UIColor.black.cgColor
  }

  // ---- Kalite / bitrate ----
  func setQuality(_ q: String) {
    let changed = q != quality
    quality = q
    presetBitrate = q == "low" ? 1_500_000 : q == "high" ? 6_000_000 : 3_000_000
    if changed, running { Task { await applyOrientation(); await applyOverlays() } }
    Task { await applyBitrate() }
  }

  func setBitrateKbps(_ kbps: Int) {
    customBitrate = (300...20000).contains(kbps) ? kbps * 1000 : 0
    Task { await applyBitrate() }
  }

  private func applyBitrate() async {
    for i in 0..<2 {
      guard let s = sessions[i] else { continue }
      let st = await s.stream
      var v = await st.videoSettings
      v.bitRate = videoBitrate
      try? await st.setVideoSettings(v)
      await st.setBitRateStrategy(makeStrategy(i))
    }
  }

  private func makeStrategy(_ i: Int) -> PenguBitRate {
    let cap = ecoLevel >= 1 ? min(videoBitrate, 2_500_000) : videoBitrate
    return PenguBitRate(max: cap) { [weak self] bits, insufficient in
      Task { @MainActor in
        self?.sentBits[i] = bits
        self?.congested[i] = insufficient
      }
    }
  }

  // ---- Yayın ----
  func start(_ list: [String]) async throws {
    if !running { await setUp() }
    let (w, h) = dims()
    for i in 0..<2 {
      let url = i < list.count ? list[i].trimmingCharacters(in: .whitespaces) : ""
      if url.isEmpty || wanted[i] { continue }
      guard let u = URL(string: url) else { emit(i, "error", "Adres hatalı"); continue }
      guard let s = try await SessionBuilderFactory.shared.make(u).setMode(.publish).build() else {
        emit(i, "error", "Bağlantı kurulamadı"); continue
      }
      sessions[i] = s
      wanted[i] = true
      urls[i] = url
      let st = await s.stream
      var v = await st.videoSettings
      v.videoSize = CGSize(width: w, height: h)
      v.bitRate = videoBitrate
      v.maxKeyFrameIntervalDuration = 2
      try? await st.setVideoSettings(v)
      var a = await st.audioSettings
      a.bitRate = 128_000
      try? await st.setAudioSettings(a)
      await st.setBitRateStrategy(makeStrategy(i))
      await mixer.addOutput(st)
      watchState(i, s)
      connect(i)
    }
    if wanted[0] || wanted[1] { UIApplication.shared.isIdleTimerDisabled = true }
  }

  private func watchState(_ i: Int, _ s: any Session) {
    Task { [weak self] in
      for await state in await s.readyState {
        await MainActor.run {
          guard let self, self.sessions[i] != nil else { return }
          switch state {
          case .connecting: self.emit(i, self.live[i] ? "reconnecting" : "connecting")
          case .open: self.live[i] = true; self.emit(i, "live")
          case .closing, .closed: self.live[i] = false
          }
        }
      }
    }
  }

  // Bağlan; koparsa ya da bağlanamazsa yayıncı bitirene kadar 3 sn'de bir tekrar dene
  private func connect(_ i: Int) {
    guard wanted[i], let s = sessions[i] else { return }
    Task { [weak self] in
      do {
        try await s.connect {
          Task { @MainActor [weak self] in
            guard let self, self.wanted[i] else { return }
            self.live[i] = false
            self.emit(i, "reconnecting", "Bağlantı koptu")
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.connect(i) }
          }
        }
      } catch {
        await MainActor.run {
          guard let self, self.wanted[i] else { return }
          let msg = String(describing: error)
          if msg.lowercased().contains("badname") || msg.lowercased().contains("unpublish") || msg.lowercased().contains("rejected") {
            self.emit(i, "error", "Yayın anahtarı kabul edilmedi")
          } else {
            self.emit(i, "reconnecting", "Bağlanılamadı, tekrar deneniyor")
          }
          DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.connect(i) }
        }
      }
    }
  }

  func stop() async {
    for i in 0..<2 {
      guard let s = sessions[i] else { continue }
      wanted[i] = false
      sessions[i] = nil
      live[i] = false
      sentBits[i] = 0
      try? await s.close()
      await mixer.removeOutput(await s.stream)
      emit(i, "idle")
    }
    if lowMode { await setLowMode(false) }
    alert.clear()
    UIApplication.shared.isIdleTimerDisabled = false
  }

  func switchCamera() async {
    mainFront.toggle()
    await attachCameras()
  }

  func setMuted(_ m: Bool) async {
    muted = m
    var s = await mixer.audioMixerSettings
    var t = s.tracks[0] ?? .init()
    t.isMuted = m
    s.tracks[0] = t
    await mixer.setAudioMixerSettings(s)
  }

  // ---- Saniyelik kontrol: istatistik, şarj / ısı, düşük bitrate ----
  private var tickCount = 0
  private func tick() {
    tickCount += 1
    if tickCount % 5 == 1 { checkPower() }
    checkLowBitrate()
    var cur = 0
    for i in 0..<2 where wanted[i] && live[i] { cur = cur == 0 ? sentBits[i] : min(cur, sentBits[i]) }
    onStats([
      "twitch": Double(live[0] ? sentBits[0] : 0),
      "kick": Double(live[1] ? sentBits[1] : 0),
      "target": Double(videoBitrate),
      "current": Double(cur > 0 ? cur : videoBitrate),
      "lowMode": lowMode,
      "camAspect": Double(overlays["cam"] != nil ? camAspect() : 0),
      "power": power,
    ])
  }

  private func checkPower() {
    let dev = UIDevice.current
    let pct = dev.batteryLevel >= 0 ? Int(dev.batteryLevel * 100) : -1
    let charging = dev.batteryState == .charging || dev.batteryState == .full
    let save = ProcessInfo.processInfo.isLowPowerModeEnabled
    let thermal: Int = {
      switch ProcessInfo.processInfo.thermalState {
      case .nominal: return 0
      case .fair: return 1
      case .serious: return 2
      case .critical: return 3
      @unknown default: return 0
      }
    }()
    let level = thermal >= 3 ? 2 : (thermal >= 2 || save || (pct >= 0 && pct <= 15 && !charging)) ? 1 : 0
    if level != ecoLevel {
      ecoLevel = level
      fps = level == 2 ? 20 : level == 1 ? 24 : 30
      Task {
        try? await mixer.setFrameRate(fps)
        await applyBitrate()
        if level == 2, overlays["cam"] != nil {
          await removeOverlay("cam")
          await attachCameras()
          notice("Telefon çok ısındı: ikinci kamera kapatıldı (yayın takılmasın diye)")
        }
      }
    }
    power = ["battery": Double(pct), "charging": charging, "save": save, "thermal": Double(thermal), "eco": Double(level)]
  }

  // İnternet en düşük bitrate'e bile yetmiyorsa "Bitrate düşük, lütfen bekleyiniz" görüntüsü
  private func checkLowBitrate() {
    let active = (0..<2).filter { wanted[$0] && live[$0] }
    guard !active.isEmpty else { return }
    let floor = max(400_000, videoBitrate / 10)
    let worst = active.map { sentBits[$0] }.min() ?? 0
    let bad = active.contains { congested[$0] } && worst > 0 && worst < floor
    let now = Date()
    if !lowMode {
      if bad { if lowSince == nil { lowSince = now }; if now.timeIntervalSince(lowSince!) > 8 { Task { await setLowMode(true) } } }
      else { lowSince = nil }
    } else {
      if !active.contains(where: { congested[$0] }) { if okSince == nil { okSince = now }; if now.timeIntervalSince(okSince!) > 8 { Task { await setLowMode(false) } } }
      else { okSince = nil }
    }
  }

  private var waiting: ImageScreenObject?
  private func setLowMode(_ on: Bool) async {
    guard on != lowMode else { return }
    lowMode = on
    lowSince = nil; okSince = nil
    let (w, h) = dims()
    let img = on ? waitingImage(w, h) : nil
    await setWaiting(img, CGSize(width: w, height: h))
    for i in 0..<2 where wanted[i] { emit(i, live[i] ? "live" : "reconnecting") }
  }

  @ScreenActor
  private func setWaiting(_ img: CGImage?, _ size: CGSize) async {
    if let old = await waiting { try? await mixer.screen.removeChild(old) }
    guard let img else { await MainActor.run { self.waiting = nil }; return }
    let o = ImageScreenObject()
    o.cgImage = img
    o.size = size
    try? await mixer.screen.addChild(o)
    await MainActor.run { self.waiting = o }
  }

  private func waitingImage(_ w: Int, _ h: Int) -> CGImage? {
    let r = UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; return f }())
    let img = r.image { ctx in
      UIColor(red: 17 / 255, green: 24 / 255, blue: 39 / 255, alpha: 1).setFill()
      ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
      let p = NSMutableParagraphStyle(); p.alignment = .center
      let big: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: CGFloat(h) / 9), .foregroundColor: UIColor.white, .paragraphStyle: p]
      let small: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: CGFloat(h) / 16), .foregroundColor: UIColor(white: 0.8, alpha: 1), .paragraphStyle: p]
      ("Bitrate düşük" as NSString).draw(in: CGRect(x: 0, y: CGFloat(h) / 2 - CGFloat(h) / 6, width: CGFloat(w), height: CGFloat(h) / 6), withAttributes: big)
      ("Lütfen bekleyiniz…" as NSString).draw(in: CGRect(x: 0, y: CGFloat(h) / 2 + CGFloat(h) / 30, width: CGFloat(w), height: CGFloat(h) / 10), withAttributes: small)
    }
    return img.cgImage
  }

  // ---- Ekran öğeleri (logo, resim, donate bar, ikinci kamera) ----
  final class Overlay {
    let id: String
    var type: String
    var x: Double, y: Double, w: Double
    var src: String, shape: String
    var mirror: Bool
    var sound = true
    var snd = "" // 🔔 alert yazısı ilk göründüğünde çalınacak ses (https)
    var sndLocal = "hp" // yayıncının telefonunda: "hp" sadece kulaklıkta, "all" her zaman, "off" hiç
    var aspect: Double = 1
    var original: CGImage? // logo / resim: asıl görüntü (yayına ekranda kaplayacağı boyuta küçültülüp verilir)
    var px: CGSize = .zero // yayındaki boyutu (piksel)
    var image: ImageScreenObject?
    var cam: VideoTrackScreenObject?
    var web: WKWebView?
    // Donate sayfasının fotoğrafı çekilirken yenisi istenmez (telefon yorulunca istekler üst üste binmesin)
    var snapping = false
    // Hareketli resim (GIF sponsor logosu vb.): kareler, süreleri ve yayın boyutuna küçültülmüş halleri
    var gifFrames: [CGImage] = []
    var gifDelays: [Double] = []
    var gifScaled: [CGImage] = []
    var gifIdx = 0
    var gifNext: CFTimeInterval = 0
    var lastSnap: CFTimeInterval = 0
    var lastTook: CFTimeInterval = 0
    init(id: String, type: String, x: Double, y: Double, w: Double, src: String, shape: String, mirror: Bool) {
      self.id = id; self.type = type; self.x = x; self.y = y; self.w = w; self.src = src; self.shape = shape; self.mirror = mirror
    }
  }

  private var overlays: [String: Overlay] = [:]
  private var overlayJson = "[]"

  func setOverlays(_ json: String) {
    overlayJson = json
    guard running else { return }
    Task { await applyOverlays() }
  }

  // Ekran öğeleri aynı anda iki kez işlenmesin: geçiş animasyonu saniyede 20 güncelleme gönderiyor ve
  // işlem arada bekliyor (await). Üst üste binince aynı resim iki kez oluşturulup biri ekranda sahipsiz
  // kalıyordu (iki resim birden / yanlış yerde resim). Şimdi biri bitmeden diğeri başlamaz; arada gelen
  // değişiklikler bitince en son haliyle bir kez daha uygulanır.
  private var applying = false
  private var applyAgain = false
  private func applyOverlays() async {
    if applying { applyAgain = true; return }
    applying = true
    repeat {
      applyAgain = false
      await applyOverlaysNow()
    } while applyAgain
    applying = false
  }

  private func applyOverlaysNow() async {
    guard let data = overlayJson.data(using: .utf8),
          let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return }
    let list = arr.filter { ($0["on"] as? Bool) ?? true }
    let ids = Set(list.compactMap { $0["id"] as? String })
    for id in overlays.keys where !ids.contains(id) { await removeOverlay(id) }
    var camChanged = false
    for o in list {
      guard let id = o["id"] as? String, let type = o["type"] as? String else { continue }
      let rawSrc = o["src"] as? String ?? ""
      let src = type == "image" ? Self.resolvePath(rawSrc) : rawSrc
      let shape = o["shape"] as? String ?? "bar"
      let mirror = o["mirror"] as? Bool ?? false
      var ov = overlays[id]
      if let cur = ov, cur.type != type || cur.src != src || cur.shape != shape { await removeOverlay(id); ov = nil }
      if ov == nil {
        let n = Overlay(id: id, type: type, x: 0, y: 0, w: 15, src: src, shape: shape, mirror: mirror)
        n.snd = Self.resolvePath(o["snd"] as? String ?? "")
        n.sndLocal = o["sl"] as? String ?? "hp"
        guard await create(n) else { continue }
        overlays[id] = n
        ov = n
        if type == "cam" { camChanged = true }
      }
      guard let ov else { continue }
      if ov.type == "cam" && ov.mirror != mirror { camChanged = true }
      ov.x = o["x"] as? Double ?? 0
      ov.y = o["y"] as? Double ?? 0
      ov.w = o["w"] as? Double ?? 15
      ov.mirror = mirror
      ov.sound = o["sound"] as? Bool ?? true
      await place(ov)
    }
    if camChanged { await attachCameras() }
    let hasWeb = overlays.values.contains { $0.web != nil }
    let hasGif = overlays.values.contains { !$0.gifFrames.isEmpty }
    webTimer?.invalidate(); webTimer = nil
    if hasWeb || hasGif {
      webTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { [weak self] _ in
        Task { @MainActor in
          if hasWeb { self?.snapWeb() }
          if hasGif { self?.stepGifs() }
        }
      }
    }
  }

  private func create(_ o: Overlay) async -> Bool {
    switch o.type {
    case "logo":
      guard let img = Self.logoImage() else {
        notice("PenguLive logosu yüklenemedi")
        return false
      }
      o.aspect = Double(img.height) / Double(img.width)
      o.original = img
      o.image = await makeImageObject(nil)
      return o.image != nil
    case "image":
      // GIF ise hareketli çiz (OBS'teki gibi sürekli oynar)
      if let gif = Self.loadGif(o.src) {
        let (frames, delays) = gif
        o.gifFrames = frames; o.gifDelays = delays; o.gifIdx = 0; o.gifScaled = []
        o.aspect = Double(frames[0].height) / Double(frames[0].width)
        o.original = frames[0]
        o.image = await makeImageObject(nil)
        return o.image != nil
      }
      guard let ui = UIImage(contentsOfFile: o.src), let img = downscale(ui) else { return false }
      o.aspect = Double(img.height) / Double(img.width)
      o.original = img
      o.image = await makeImageObject(nil)
      return o.image != nil
    case "text":
      // 🔔 Alert yazısı: uygulama kendisi çizer (sayfa yüklemez); ilk göründüğünde sesi çalar
      guard let img = Self.textImage(o.src) else { return false }
      o.aspect = Double(img.height) / Double(img.width)
      o.original = img
      o.image = await makeImageObject(nil)
      if o.image != nil && (o.snd.hasPrefix("https://") || o.snd.hasPrefix("/")) { alert.playAlert(o.snd); playLocal(o.snd, o.sndLocal) }
      return o.image != nil
    case "web":
      guard o.src.hasPrefix("https://"), let u = URL(string: o.src) else { return false }
      let (pw, ph) = o.shape == "box" ? (800, 600) : (1200, 300)
      o.aspect = Double(ph) / Double(pw)
      let cfg = WKWebViewConfiguration()
      cfg.allowsInlineMediaPlayback = true
      cfg.mediaTypesRequiringUserActionForPlayback = []
      // 🔊 Uyarı sesleri: sayfa ses çalınca bize haber versin (sesi yayına biz ekleriz)
      cfg.userContentController.add(alert, name: "penguAudio")
      cfg.userContentController.addUserScript(WKUserScript(source: AlertAudio.hookScript(id: o.id), injectionTime: .atDocumentStart, forMainFrameOnly: false))
      let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: pw, height: ph), configuration: cfg)
      wv.isOpaque = false
      wv.backgroundColor = .clear
      wv.scrollView.backgroundColor = .clear
      wv.isUserInteractionEnabled = false
      wv.alpha = 0.01 // ekranda görünmez; sadece yayına çizilir
      insertSubview(wv, at: 0)
      wv.load(URLRequest(url: u))
      o.web = wv
      o.image = await makeImageObject(nil)
      return true
    case "cam":
      guard multiCam else {
        notice("Bu iPhone ön ve arka kamerayı aynı anda açamıyor (dual cam iPhone XS ve sonrasında var)")
        return false
      }
      o.aspect = 9.0 / 16.0
      o.cam = await makeCamObject()
      return true
    default:
      return false
    }
  }

  // GIF dosyası: birden çok karesi varsa kareleri (en fazla 150, büyükse küçültülmüş) ve her karenin süresi
  // GIF'ler bellekte en fazla ~32 MB yer kaplasın (büyük / uzun GIF telefonu çökertmesin): kareler en fazla
  // 400 piksele küçültülür, gerekirse araya kare atlanır (atlanan karelerin süresi kalana eklenir).
  // Sırayla gösterilen logolarda her değişimde dosyayı baştan açmamak için son 3 GIF hafızada tutulur.
  @MainActor private static var gifCache: [String: ([CGImage], [Double])] = [:]
  @MainActor private static var gifCacheOrder: [String] = []
  @MainActor static func loadGif(_ path: String) -> ([CGImage], [Double])? {
    if let c = gifCache[path] { return c }
    guard let r = decodeGif(path) else { return nil }
    gifCache[path] = r
    gifCacheOrder.removeAll { $0 == path }
    gifCacheOrder.append(path)
    while gifCacheOrder.count > 3 { gifCache.removeValue(forKey: gifCacheOrder.removeFirst()) }
    return r
  }
  nonisolated static func decodeGif(_ path: String) -> ([CGImage], [Double])? {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
    let n = CGImageSourceGetCount(src)
    guard n > 1 else { return nil }
    let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 400, kCGImageSourceCreateThumbnailWithTransform: true]
    guard let first = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
    let frameBytes = max(1, first.width * first.height * 4)
    let maxFrames = max(2, min(150, 32_000_000 / frameBytes))
    let step = max(1, Int((Double(n) / Double(maxFrames)).rounded(.up)))
    func delay(_ i: Int) -> Double {
      var d = 0.1
      if let props = CGImageSourceCopyPropertiesAtIndex(src, i, nil) as? [CFString: Any], let g = props[kCGImagePropertyGIFDictionary] as? [CFString: Any] {
        d = (g[kCGImagePropertyGIFUnclampedDelayTime] as? Double) ?? (g[kCGImagePropertyGIFDelayTime] as? Double) ?? 0.1
      }
      return d < 0.02 ? 0.1 : d
    }
    var frames: [CGImage] = []
    var delays: [Double] = []
    var i = 0
    while i < n && frames.count < maxFrames {
      guard let img = i == 0 ? first : CGImageSourceCreateThumbnailAtIndex(src, i, opts as CFDictionary) else { i += step; continue }
      frames.append(img)
      delays.append((i..<min(n, i + step)).reduce(0.0) { $0 + delay($1) })
      i += step
    }
    return frames.count > 1 ? (frames, delays) : nil
  }


  // Hareketli resimlerin sıradaki karesini yayına koy
  private func stepGifs() {
    let now = CACurrentMediaTime()
    for o in overlays.values where o.gifScaled.count > 1 && now >= o.gifNext {
      o.gifIdx = (o.gifIdx + 1) % o.gifScaled.count
      o.gifNext = now + (o.gifIdx < o.gifDelays.count ? o.gifDelays[o.gifIdx] : 0.1)
      let img = o.gifScaled[o.gifIdx]
      let obj = o.image
      Task { @ScreenActor in obj?.cgImage = img }
    }
  }

  private func downscale(_ ui: UIImage) -> CGImage? {
    let maxSide: CGFloat = 1280
    let s = ui.size
    let k = min(1, maxSide / max(s.width, s.height))
    if k >= 1 { return ui.cgImage }
    let size = CGSize(width: s.width * k, height: s.height * k)
    let f = UIGraphicsImageRendererFormat(); f.scale = 1
    return UIGraphicsImageRenderer(size: size, format: f).image { _ in ui.draw(in: CGRect(origin: .zero, size: size)) }.cgImage
  }

  // Logo dosyası: uygulama paketinin içindeki PenguLiveAssets.bundle (bulunamazsa diğer paketlere de bakılır)
  // Alert yazısı: beyaz, kalın, siyah kenarlı, ortalı (en fazla 3 satır; uzunsa yazı küçülür).
  // "\u{1}isim\u{2}" arasındaki kısım (kişinin adı) sarı yazılır.
  private static func textImage(_ raw: String) -> CGImage? {
    let ns = raw as NSString
    let plain = raw.replacingOccurrences(of: "\u{1}", with: "").replacingOccurrences(of: "\u{2}", with: "")
    if plain.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return nil }
    let a = ns.range(of: "\u{1}").location, b = ns.range(of: "\u{2}").location
    let bw: CGFloat = 900, pad: CGFloat = 24, inner = bw - pad * 2
    let para = NSMutableParagraphStyle()
    para.alignment = .center
    para.lineBreakMode = .byWordWrapping
    func make(_ size: CGFloat) -> NSAttributedString {
      let s = NSMutableAttributedString(string: plain, attributes: [
        .font: UIFont.systemFont(ofSize: size, weight: .heavy),
        .foregroundColor: UIColor.white,
        .strokeColor: UIColor.black,
        .strokeWidth: -6.0,
        .paragraphStyle: para,
      ])
      if a != NSNotFound, b != NSNotFound, b > a + 1, b - 1 <= (plain as NSString).length {
        s.addAttribute(.foregroundColor, value: UIColor(red: 0.984, green: 0.749, blue: 0.141, alpha: 1), range: NSRange(location: a, length: b - a - 1))
      }
      return s
    }
    let opts: NSStringDrawingOptions = [.usesLineFragmentOrigin, .usesFontLeading]
    var size: CGFloat = 68
    var str = make(size)
    var r = str.boundingRect(with: CGSize(width: inner, height: .greatestFiniteMagnitude), options: opts, context: nil)
    while r.height > UIFont.systemFont(ofSize: size, weight: .heavy).lineHeight * 3.3 && size > 32 {
      size -= 6
      str = make(size)
      r = str.boundingRect(with: CGSize(width: inner, height: .greatestFiniteMagnitude), options: opts, context: nil)
    }
    let h = ceil(r.height) + pad * 2
    let f = UIGraphicsImageRendererFormat()
    f.scale = 1
    f.opaque = false
    let img = UIGraphicsImageRenderer(size: CGSize(width: bw, height: h), format: f).image { _ in
      str.draw(with: CGRect(x: pad, y: pad, width: inner, height: h - pad * 2), options: opts, context: nil)
    }
    return img.cgImage
  }

  // 🔔 Alert sesi yayıncının telefonunda da çalsın. "hp": sadece kulaklık takılıysa (hoparlörden çalarsa
  // mikrofon duyup yayına ikinci kez, yankılı gider), "all": her zaman, "off": hiç.
  private var localPlayer: AVAudioPlayer?
  private func playLocal(_ s: String, _ mode: String) {
    guard mode != "off" else { return }
    if mode != "all" {
      let hp: [AVAudioSession.Port] = [.headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .usbAudio]
      guard AVAudioSession.sharedInstance().currentRoute.outputs.contains(where: { hp.contains($0.portType) }) else { return }
    }
    if s.hasPrefix("/") {
      guard let p = try? AVAudioPlayer(contentsOf: URL(fileURLWithPath: s)) else { return }
      localPlayer = p
      p.play()
      // Uzun ses alerti uzatmasın: en fazla 10 saniye
      Task { @MainActor [weak p] in
        try? await Task.sleep(nanoseconds: 10_000_000_000)
        p?.stop()
      }
      return
    }
    guard let u = URL(string: s) else { return }
    URLSession.shared.dataTask(with: u) { [weak self] data, _, _ in
      guard let data else { return }
      Task { @MainActor [weak self] in
        guard let self, let p = try? AVAudioPlayer(data: data) else { return }
        self.localPlayer = p
        p.play()
      }
    }.resume()
  }

  // Uygulama güncellenince iPhone uygulama klasörünün yolu değişebiliyor: kayıtlı eski yol yoksa
  // aynı dosyayı bugünkü klasörde ara (seçilen GIF / resim / ses kaybolmasın)
  nonisolated static func resolvePath(_ p: String) -> String {
    guard p.hasPrefix("/"), !FileManager.default.fileExists(atPath: p), let r = p.range(of: "/pengu_overlays/") else { return p }
    let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("pengu_overlays", isDirectory: true)
    return dir.appendingPathComponent(String(p[r.upperBound...])).path
  }

  private static func logoImage() -> CGImage? {
    var bundles = [Bundle(for: PenguLiveView.self), Bundle.main]
    bundles += Bundle.allBundles + Bundle.allFrameworks
    for b in bundles {
      if let u = b.url(forResource: "PenguLiveAssets", withExtension: "bundle"), let ab = Bundle(url: u),
         let path = ab.path(forResource: "pengulive_logo", ofType: "png"), let img = UIImage(contentsOfFile: path)?.cgImage { return img }
      if let path = b.path(forResource: "pengulive_logo", ofType: "png"), let img = UIImage(contentsOfFile: path)?.cgImage { return img }
    }
    return nil
  }

  // Yayın birleştirici görüntüleri kendi boyutunda çizer (büyütüp küçültmez): yayında kaplayacağı
  // piksel boyutuna biz küçültürüz. Aksi halde görüntü ekrandan taşar (görünmez / uygulama çöker).
  nonisolated static func scaled(_ img: CGImage, _ size: CGSize) -> CGImage? {
    let w = max(1, Int(size.width)), h = max(1, Int(size.height))
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    ctx.interpolationQuality = .high
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    return ctx.makeImage()
  }

  private static let blank: CGImage? = {
    let ctx = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    return ctx?.makeImage()
  }()

  @ScreenActor
  private func makeImageObject(_ img: CGImage?) async -> ImageScreenObject? {
    let o = ImageScreenObject()
    o.cgImage = img
    o.horizontalAlignment = .left
    o.verticalAlignment = .top
    try? await mixer.screen.addChild(o)
    return o
  }

  @ScreenActor
  private func makeCamObject() async -> VideoTrackScreenObject {
    let o = VideoTrackScreenObject()
    o.cornerRadius = 12
    o.videoGravity = .resizeAspectFill
    o.horizontalAlignment = .left
    o.verticalAlignment = .top
    try? await mixer.screen.addChild(o)
    return o
  }

  private func removeOverlay(_ id: String) async {
    guard let o = overlays.removeValue(forKey: id) else { return }
    o.web?.stopLoading()
    o.web?.configuration.userContentController.removeScriptMessageHandler(forName: "penguAudio")
    o.web?.removeFromSuperview()
    await removeObjects(o.image, o.cam)
  }

  @ScreenActor
  private func removeObjects(_ a: ImageScreenObject?, _ b: VideoTrackScreenObject?) async {
    if let a { try? await mixer.screen.removeChild(a) }
    if let b { try? await mixer.screen.removeChild(b) }
  }

  // İkinci kameranın görüntüsü ekranın yönüyle aynı oranda gelir
  private func camAspect() -> Double {
    let (w, h) = dims()
    return Double(h) / Double(w)
  }

  private func place(_ o: Overlay) async {
    let (sw, sh) = dims()
    if o.type == "cam" { o.aspect = camAspect() }
    let wPct = min(max(o.w, 2), 100)
    // Tam piksel ve her zaman ekranın içinde (taşan görüntü yayını bozar)
    let width = max(2, min(sw, Int(Double(sw) * wPct / 100)))
    let height = max(2, min(sh, Int(Double(width) * o.aspect)))
    var x = min(max(0, Int(Double(sw) * o.x / 100)), sw - width)
    var y = min(max(0, Int(Double(sh) * o.y / 100)), sh - height)
    // HaishinKit GPU çizicisi tam (0,0) konumunu ters çeviriyor (sol üst yerine sol alta çiziyor):
    // tam köşeyi 1 piksel aşağı al
    if x == 0 && y == 0 {
      if height < sh { y = 1 } else if width < sw { x = 1 }
    }
    let size = CGSize(width: width, height: height)
    let margin = UIEdgeInsets(top: CGFloat(y), left: CGFloat(x), bottom: 0, right: 0)
    // Yerini ve boyutunu resimden önce de sonra da ayarla: önce ayarlanmazsa yeni resim bir an varsayılan
    // yerde (çizici ters çevirdiği için sol altta) görünüyor; sonra ayarlanmazsa resim gelince yeri bozuluyor
    await layoutObject(o.image, o.cam, size, margin)
    if o.px != size {
      o.px = size
      if !o.gifFrames.isEmpty {
        // Önce o anki kare hemen; bütün kareler arka planda küçültülür (boyut hızlı değişirken, ör. geçiş
        // animasyonunda, telefon takılmasın). Bu arada boyut yine değiştiyse eski sonuç kullanılmaz.
        let frames = o.gifFrames
        o.gifScaled = []
        await setImage(o.image, Self.scaled(frames[min(o.gifIdx, frames.count - 1)], size))
        Task.detached(priority: .userInitiated) {
          let all = frames.compactMap { Self.scaled($0, size) }
          await MainActor.run { if o.px == size { o.gifScaled = all; o.gifIdx = 0 } }
        }
      } else if let orig = o.original { await setImage(o.image, Self.scaled(orig, size)) }
      else if o.web != nil { await setImage(o.image, Self.blank) } // donate bar: bir sonraki görüntüde yeni boyutta gelir
      await layoutObject(o.image, o.cam, size, margin)
    }
  }

  @ScreenActor
  private func setImage(_ obj: ImageScreenObject?, _ img: CGImage?) async {
    obj?.cgImage = img
  }

  // Yön / kalite değişirken: ekran boyutu değişmeden önce tüm öğeleri köşede 1 piksele indir
  // (eski konumdaki öğe yeni, küçük ekrandan taşıp uygulamayı çökertmesin)
  private func collapseOverlays() async {
    for o in overlays.values {
      o.px = .zero
      if o.image != nil { await setImage(o.image, Self.blank) }
      await layoutObject(o.image, o.cam, CGSize(width: 1, height: 1), .zero)
    }
  }

  private func placeCam(_ o: Overlay) async {
    await setCamTrack(o.cam, mainFront ? 0 : 1)
    await place(o)
  }

  @ScreenActor
  private func setCamTrack(_ cam: VideoTrackScreenObject?, _ track: UInt8) async {
    cam?.track = track
  }

  @ScreenActor
  private func layoutObject(_ img: ImageScreenObject?, _ cam: VideoTrackScreenObject?, _ size: CGSize, _ margin: UIEdgeInsets) async {
    for obj in [img as ScreenObject?, cam as ScreenObject?] {
      guard let obj else { continue }
      // İkinci kamera nesnesi kendini sonradan ortaya hizalıyor: her seferinde sol-üste sabitle
      obj.horizontalAlignment = .left
      obj.verticalAlignment = .top
      obj.size = size
      obj.layoutMargin = margin
      obj.invalidateLayout()
    }
  }

  // Donate sayfalarının görüntüsünü saniyede 2 kez yayına aktar.
  // Fotoğraf doğrudan yayındaki boyutta çekilir (büyük çekip küçültmek telefonu yorar). Önceki fotoğraf
  // henüz bitmediyse yenisi istenmez; fotoğraf uzun sürüyorsa (abone uyarısı animasyonu gibi) daha seyrek çekilir.
  private func snapWeb() {
    for o in overlays.values {
      guard let wv = o.web, let obj = o.image, o.px.width > 1 else { continue }
      if o.snapping { continue }
      // Uyarı oynarken saniyede ~30, sakinken saniyede 2 fotoğraf. Aynı anda tek fotoğraf çekildiği için fotoğraf
      // uzun sürüyorsa küçük bir pay yeterli (eskiden 2 katı bekleniyordu, kare sayısı yarıya düşüyordu)
      let now = CACurrentMediaTime()
      let gap = max(now < webActiveUntil ? 1.0 / 30 : 0.5, o.lastTook * 1.25)
      if now - o.lastSnap < gap { continue }
      o.lastSnap = now
      let size = o.px
      let cfg = WKSnapshotConfiguration()
      cfg.afterScreenUpdates = false
      // snapshotWidth nokta cinsinden: ekran ölçeğine bölünür ki çıkan resim yayındaki piksel boyutunda olsun
      cfg.snapshotWidth = NSNumber(value: Double(min(size.width / max(wv.window?.screen.scale ?? UIScreen.main.scale, 1), wv.bounds.width)))
      o.snapping = true
      let t0 = CACurrentMediaTime()
      wv.takeSnapshot(with: cfg) { [weak self] img, _ in
        o.snapping = false
        let took = CACurrentMediaTime() - t0
        o.lastTook = took
        if took > 0.25 {
          if let self, !self.slowNoticeShown {
            self.slowNoticeShown = true
            self.notice("Bağış / uyarı sayfası telefonu yoruyor: yayın takılmasın diye daha seyrek çiziliyor. Streamlabs'ta uyarıyı video yerine GIF yaparsan daha akıcı olur.")
          }
        }
        guard let cg = img?.cgImage, let small = Self.scaled(cg, size) else { return }
        Task { @ScreenActor in
          guard o.px == size else { return } // bu arada boyut değiştiyse eski görüntüyü koyma
          obj.cgImage = small
        }
      }
    }
  }
}


/// 🎙️ Yayına giden (karıştırılmış) sesin seviyesi: 0 sessiz … 1 çok yüksek
final class MicMeter: MediaMixerOutput, @unchecked Sendable {
  private let lock = NSLock()
  private var peak: Float = 0

  var videoTrackId: UInt8? { get async { nil } }
  var audioTrackId: UInt8? { get async { UInt8.max } }

  func selectTrack(_ id: UInt8?, mediaType: CMFormatDescription.MediaType) async {}
  func mixer(_ mixer: MediaMixer, didOutput sampleBuffer: CMSampleBuffer) {}

  func mixer(_ mixer: MediaMixer, didOutput buffer: AVAudioPCMBuffer, when: AVAudioTime) {
    let n = Int(buffer.frameLength)
    guard n > 0 else { return }
    var sum: Float = 0
    var count = 0
    if let ch = buffer.floatChannelData {
      let step = buffer.stride
      let p = ch[0]
      var i = 0
      while i < n * step { let v = p[i]; sum += v * v; count += 1; i += step * 4 }
    } else if let ch = buffer.int16ChannelData {
      let step = buffer.stride
      let p = ch[0]
      var i = 0
      while i < n * step { let v = Float(p[i]) / 32768; sum += v * v; count += 1; i += step * 4 }
    } else { return }
    guard count > 0 else { return }
    let rms = sqrt(sum / Float(count))
    let db = 20 * log10(max(rms, 0.00001)) // -100 … 0
    let level = min(1, max(0, (db + 55) / 50))
    lock.lock(); if level > peak { peak = level }; lock.unlock()
  }

  func take() -> Float {
    lock.lock(); defer { lock.unlock() }
    let p = peak
    peak = 0
    return p
  }
}
