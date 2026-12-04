package com.lkjsxc.lava89

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.UUID

// Runs in :transfer without constructing a WebView. Export is explicit and
// password authenticated. New profiles are imported only before first use.
class TransferActivity : Activity() {
  private val source: Boolean
    get() = BuildConfig.APPLICATION_ID == "com.lkjsxc.lkjstr"
  private val profile: File
    get() = File(applicationInfo.dataDir, "app_webview")
  private lateinit var status: TextView
  private lateinit var transfer: Button
  private lateinit var open: Button
  private var busy = false

  private external fun nativeTransfer(
    export: Boolean, profile: String, file: String, password: String,
  ): Boolean

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    if (!source && profile.list()?.isNotEmpty() == true) {
      launchMain()
      return
    }
    val root = LinearLayout(this)
    root.orientation = LinearLayout.VERTICAL
    val pad = (24 * resources.displayMetrics.density).toInt()
    root.setPadding(pad, pad, pad, pad)
    status = TextView(this)
    status.setText(if (source) R.string.transfer_source else R.string.transfer_target)
    root.addView(status)
    transfer = Button(this)
    transfer.setText(if (source) R.string.transfer_export else R.string.transfer_import)
    transfer.setOnClickListener { chooseFile() }
    root.addView(transfer)
    open = Button(this)
    open.setText(if (source) R.string.transfer_open_old else R.string.transfer_open_new)
    open.setOnClickListener { launchMain() }
    root.addView(open)
    setContentView(root)
  }

  private fun launchMain() {
    if (busy) return
    val intent = Intent(this, MainActivity::class.java)
    // Preserve a cold Nostr link forwarded by the system.
    if (this.intent.action == Intent.ACTION_VIEW &&
        this.intent.data?.scheme == "nostr") {
      intent.action = Intent.ACTION_VIEW
      intent.data = this.intent.data
    }
    startActivity(intent)
    finish()
  }

  private fun chooseFile() {
    if (busy) return
    val picker = Intent(if (source) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT)
    picker.addCategory(Intent.CATEGORY_OPENABLE)
    picker.type = "application/octet-stream"
    if (source) picker.putExtra(Intent.EXTRA_TITLE, "lava89-profile.l89")
    startActivityForResult(picker, 89)
  }

  @Deprecated("Android document picker result")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode != 89 || resultCode != RESULT_OK || busy) return
    val uri = data?.data ?: return
    val input = EditText(this)
    input.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
    AlertDialog.Builder(this)
      .setTitle(R.string.transfer_password)
      .setView(input)
      .setNegativeButton(android.R.string.cancel, null)
      .setPositiveButton(android.R.string.ok) { _, _ ->
        val password = input.text.toString()
        input.text.clear()
        if (password.toByteArray(Charsets.UTF_8).size !in 12..1024) {
          status.setText(R.string.transfer_password_length)
        } else {
          perform(uri, password)
        }
      }
      .show()
  }

  private fun perform(uri: Uri, password: String) {
    if (busy) return
    busy = true
    transfer.isEnabled = false
    open.isEnabled = false
    status.setText(R.string.transfer_working)
    Thread {
      var success = false
      if (ProfileLock.acquire(this)) {
        val directory = File(cacheDir, "lava89-transfer-" + UUID.randomUUID())
        try {
          if (!directory.mkdir()) throw IllegalStateException()
          val file = File(directory, "encrypted.l89")
          System.loadLibrary("lava89_desktop")
          if (source) {
            success = nativeTransfer(true, profile.path, file.path, password)
            if (success) {
              file.inputStream().use { from ->
                (contentResolver.openOutputStream(uri, "wt") ?: throw IllegalStateException())
                  .use { to -> copyBounded(from, to) }
              }
              // Do not announce success unless the chosen provider returns the same bytes.
              val expected = file.inputStream().use { digest(it) }
              val actual = (contentResolver.openInputStream(uri) ?: throw IllegalStateException())
                .use { digest(it) }
              success = MessageDigest.isEqual(expected, actual)
            }
          } else {
            (contentResolver.openInputStream(uri) ?: throw IllegalStateException()).use { from ->
              file.outputStream().use { to -> copyBounded(from, to) }
            }
            success = nativeTransfer(false, profile.path, file.path, password)
          }
        } catch (_: Exception) {
          success = false
        } catch (_: UnsatisfiedLinkError) {
          success = false
        } finally {
          directory.deleteRecursively()
          ProfileLock.release()
        }
      }
      runOnUiThread {
        busy = false
        status.setText(if (success) R.string.transfer_done else R.string.transfer_failed)
        transfer.isEnabled = !success || source
        open.isEnabled = true
      }
    }.start()
  }

  private fun copyBounded(input: InputStream, output: OutputStream) {
    val buffer = ByteArray(65536)
    var total = 0L
    while (true) {
      val n = input.read(buffer)
      if (n == -1) break
      total += n
      if (total > MAX_ARCHIVE) throw IllegalStateException()
      output.write(buffer, 0, n)
    }
  }

  private fun digest(input: InputStream): ByteArray {
    val hash = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(65536)
    var total = 0L
    while (true) {
      val n = input.read(buffer)
      if (n == -1) break
      total += n
      if (total > MAX_ARCHIVE) throw IllegalStateException()
      hash.update(buffer, 0, n)
    }
    return hash.digest()
  }

  companion object {
    private const val MAX_ARCHIVE = 273L * 1024 * 1024
  }
}
