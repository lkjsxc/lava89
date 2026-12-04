package com.lkjsxc.lava89

import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    check(ProfileLock.acquire(this)) { "Profile transfer is in progress" }
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }
}
