package com.lkjsxc.lava89

import android.content.Context
import java.io.File
import java.io.RandomAccessFile
import java.nio.channels.FileLock

// Main WebView process keeps the lease until process death. The transfer-only
// process can acquire it only before the WebView starts or after it has exited.
internal object ProfileLock {
  private var file: RandomAccessFile? = null
  private var lock: FileLock? = null

  @Synchronized
  fun acquire(context: Context): Boolean {
    if (lock?.isValid == true) return true
    val handle = try {
      RandomAccessFile(File(context.applicationInfo.dataDir, "lava89-profile.lock"), "rw")
    } catch (_: Exception) {
      return false
    }
    return try {
      val held = handle.channel.tryLock()
      if (held == null) {
        handle.close()
        false
      } else {
        file = handle
        lock = held
        true
      }
    } catch (_: Exception) {
      handle.close()
      false
    }
  }

  @Synchronized
  fun release() {
    try {
      lock?.release()
    } finally {
      lock = null
      file?.close()
      file = null
    }
  }
}
