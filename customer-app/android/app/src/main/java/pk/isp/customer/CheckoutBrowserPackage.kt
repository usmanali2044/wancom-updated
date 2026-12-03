package pk.isp.customer

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class CheckoutBrowserPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(CheckoutBrowserModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

private class CheckoutBrowserModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "CheckoutBrowser"

  @ReactMethod
  fun open(url: String, promise: Promise) {
    val uri = Uri.parse(url)
    if (uri.scheme != "https" || uri.host.isNullOrEmpty()) {
      promise.reject("INVALID_URL", "Invalid checkout address")
      return
    }

    val intent = Intent(Intent.ACTION_VIEW, uri)
      .addCategory(Intent.CATEGORY_BROWSABLE)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val chrome = Intent(intent).setPackage("com.android.chrome")
    val chromeActivity = chrome.resolveActivityInfo(context.packageManager, 0)
    if (chromeActivity != null &&
      (chromeActivity.applicationInfo.flags and ApplicationInfo.FLAG_SUSPENDED) == 0 &&
      launch(chrome)
    ) {
      promise.resolve(null)
      return
    }

    val browsers = context.packageManager.queryIntentActivities(intent, 0)
      .filter {
        it.activityInfo.packageName != "com.android.chrome" &&
          (it.activityInfo.applicationInfo.flags and ApplicationInfo.FLAG_SUSPENDED) == 0
      }
    for (browser in browsers) {
      if (launch(Intent(intent).setPackage(browser.activityInfo.packageName))) {
        promise.resolve(null)
        return
      }
    }
    promise.reject("NO_BROWSER", "No available browser. Enable Chrome or another browser and try again.")
  }

  private fun launch(intent: Intent): Boolean = try {
    context.startActivity(intent)
    true
  } catch (_: ActivityNotFoundException) {
    false
  } catch (_: SecurityException) {
    false
  }
}
