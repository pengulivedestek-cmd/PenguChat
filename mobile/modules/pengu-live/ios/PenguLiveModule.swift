import AVFoundation
import ExpoModulesCore
import WebKit

// 📡 iPhone'dan yayın: Android'deki PenguLiveModule.kt ile aynı arayüz (JS tarafı ikisini aynı kullanır)
public class PenguLiveModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PenguLive")

    // 🚪 Hesaptan çık: sohbet sayfalarının ortak oturumundan bir sitenin (twitch.tv / kick.com) çerezlerini ve
    // sayfa verilerini siler. Diğer sitenin oturumu kalır.
    AsyncFunction("logout") { (domain: String, promise: Promise) in
      DispatchQueue.main.async {
        let store = WKWebsiteDataStore.default()
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        store.fetchDataRecords(ofTypes: types) { records in
          let mine = records.filter { $0.displayName == domain || $0.displayName.hasSuffix("." + domain) }
          store.removeData(ofTypes: types, for: mine) {
            store.httpCookieStore.getAllCookies { cookies in
              let left = cookies.filter { $0.domain.hasSuffix(domain) }
              if left.isEmpty { promise.resolve(true); return }
              var n = left.count
              for c in left { store.httpCookieStore.delete(c) { n -= 1; if n == 0 { promise.resolve(true) } } }
            }
          }
        }
      }
    }

    // Kamera + mikrofon izni (Android'de PermissionsAndroid ile isteniyor)
    AsyncFunction("requestPermissions") { () async -> Bool in
      let cam = await AVCaptureDevice.requestAccess(for: .video)
      let mic = await AVCaptureDevice.requestAccess(for: .audio)
      return cam && mic
    }

    // Galeriden seçilen resmi uygulamanın kendi klasörüne kopyalar (önbellek silinse de kalsın)
    // Resim / ses klasörünün bugünkü yolu (iPhone'da uygulama güncellenince klasör yolu değişebiliyor)
    Function("overlayDir") { () -> String in
      FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("pengu_overlays", isDirectory: true).path
    }

    AsyncFunction("importImage") { (uri: String) throws -> String in
      let fm = FileManager.default
      let dir = fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("pengu_overlays", isDirectory: true)
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      let src = uri.hasPrefix("file://") ? URL(string: uri)! : URL(fileURLWithPath: uri)
      // Dosya uzantısı korunur (ses dosyalarının türü anlaşılsın)
      let ext = src.pathExtension.lowercased()
      let name = "img_\(Int(Date().timeIntervalSince1970 * 1000))" + (ext.count >= 2 && ext.count <= 5 ? "." + ext : "")
      let out = dir.appendingPathComponent(name)
      try fm.copyItem(at: src, to: out)
      return out.path
    }

    AsyncFunction("deleteImage") { (path: String) -> Bool in
      let fm = FileManager.default
      let dir = fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("pengu_overlays", isDirectory: true)
      let url = URL(fileURLWithPath: path).standardizedFileURL
      guard url.path.hasPrefix(dir.standardizedFileURL.path + "/") else { return false }
      return (try? fm.removeItem(at: url)) != nil
    }

    View(PenguLiveView.self) {
      Events("onStatus", "onStats", "onNotice", "onLevel")

      // "low" | "mid" | "high"
      Prop("quality") { (view: PenguLiveView, quality: String) in
        view.setQuality(quality)
      }

      // Elle bitrate (kbps); 0 = kalite seçimindeki değer
      Prop("bitrateKbps") { (view: PenguLiveView, kbps: Int) in
        view.setBitrateKbps(kbps)
      }

      // Ekran öğeleri (JSON): [{id, type: logo|image|web|cam, on, x, y, w, src, shape, mirror}]
      Prop("overlays") { (view: PenguLiveView, json: String) in
        view.setOverlays(json)
      }

      // urls[0] = Twitch, urls[1] = Kick (boş bırakılan atlanır)
      AsyncFunction("start") { (view: PenguLiveView, urls: [String]) in
        try await view.start(urls)
      }

      AsyncFunction("stop") { (view: PenguLiveView) in
        await view.stop()
      }

      AsyncFunction("switchCamera") { (view: PenguLiveView) in
        await view.switchCamera()
      }

      AsyncFunction("setMuted") { (view: PenguLiveView, muted: Bool) in
        await view.setMuted(muted)
      }
    }
  }
}
