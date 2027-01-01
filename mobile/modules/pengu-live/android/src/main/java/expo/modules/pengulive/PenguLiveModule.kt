package expo.modules.pengulive

import android.net.Uri
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class PenguLiveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PenguLive")

    // 🚪 Hesaptan çık: sohbet sayfalarının ortak oturumundan bir sitenin (twitch.tv / kick.com) çerezlerini ve
    // sayfa verilerini siler. Diğer sitenin oturumu kalır.
    AsyncFunction("logout") { domain: String ->
      val cm = android.webkit.CookieManager.getInstance()
      val hosts = listOf("https://$domain", "https://www.$domain", "https://id.$domain", "https://passport.$domain", "https://gql.$domain", "https://web.$domain")
      for (u in hosts) {
        val raw = cm.getCookie(u) ?: continue
        for (part in raw.split(";")) {
          val name = part.substringBefore("=").trim()
          if (name.isEmpty()) continue
          cm.setCookie(u, "$name=; Max-Age=0; Path=/")
          cm.setCookie(u, "$name=; Max-Age=0; Path=/; Domain=.$domain")
        }
      }
      cm.flush()
      runCatching { hosts.forEach { android.webkit.WebStorage.getInstance().deleteOrigin(it) } }
      true
    }.runOnQueue(Queues.MAIN)

    // Galeriden seçilen resmi uygulamanın kendi klasörüne kopyalar (önbellek silinse de kalsın)
    // Resim / ses klasörünün yolu
    Function("overlayDir") {
      val ctx = appContext.reactContext ?: return@Function ""
      File(ctx.filesDir, "pengu_overlays").absolutePath
    }

    AsyncFunction("importImage") { uri: String ->
      val ctx = appContext.reactContext ?: throw IllegalStateException("no context")
      val dir = File(ctx.filesDir, "pengu_overlays").apply { mkdirs() }
      // Dosya uzantısı korunur (ses dosyalarının türü anlaşılsın)
      val ext = uri.substringAfterLast('/').substringAfterLast('.', "").lowercase().takeIf { it.length in 2..5 && it.all { c -> c.isLetterOrDigit() } }
      val out = File(dir, "img_" + System.currentTimeMillis() + (ext?.let { ".$it" } ?: ""))
      val input = if (uri.startsWith("content://")) ctx.contentResolver.openInputStream(Uri.parse(uri))
        else File(uri.removePrefix("file://")).inputStream()
      input?.use { i -> out.outputStream().use { o -> i.copyTo(o) } } ?: throw IllegalStateException("Resim açılamadı")
      out.absolutePath
    }

    AsyncFunction("deleteImage") { path: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val dir = File(ctx.filesDir, "pengu_overlays").canonicalPath
      val f = File(path)
      if (f.canonicalPath.startsWith(dir + File.separator)) f.delete() else false
    }

    View(PenguLiveView::class) {
      Events("onStatus", "onStats", "onNotice", "onLevel")

      // "low" | "mid" | "high" — yayın başlamadan önce ayarlanır
      Prop("quality") { view: PenguLiveView, quality: String ->
        view.setQuality(quality)
      }

      // Ekran öğeleri (JSON): [{id, type: logo|image|web, on, x, y, w, src, shape}]
      Prop("overlays") { view: PenguLiveView, json: String ->
        view.setOverlays(json)
      }

      // Elle bitrate (kbps); 0 = kalite seçimindeki değer
      Prop("bitrateKbps") { view: PenguLiveView, kbps: Int ->
        view.setBitrateKbps(kbps)
      }

      // urls[0] = Twitch, urls[1] = Kick (boş bırakılan atlanır)
      AsyncFunction("start") { view: PenguLiveView, urls: List<String> ->
        view.start(urls)
      }.runOnQueue(Queues.MAIN)

      AsyncFunction("stop") { view: PenguLiveView ->
        view.stop()
      }.runOnQueue(Queues.MAIN)

      AsyncFunction("switchCamera") { view: PenguLiveView ->
        view.switchCamera()
      }.runOnQueue(Queues.MAIN)

      AsyncFunction("setMuted") { view: PenguLiveView, muted: Boolean ->
        view.setMuted(muted)
      }.runOnQueue(Queues.MAIN)

      OnViewDestroys { view: PenguLiveView ->
        view.release()
      }
    }
  }
}
