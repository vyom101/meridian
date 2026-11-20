package com.jasondsouza.placement;

import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.androidbrowserhelper.trusted.QualityEnforcer;
import com.google.androidbrowserhelper.trusted.TwaLauncher;

/** Opens only Placement destinations; Chrome verifies site ownership before hiding its toolbar. */
@CapacitorPlugin(name = "PlacementBrowser")
public class PlacementBrowserPlugin extends Plugin {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TwaLauncher launcher;
    private PluginCall pending;
    private Runnable timeout;

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (!PlacementDestinations.isAllowed(url)) {
            call.reject("This is not a configured Placement destination.");
            return;
        }
        getActivity().runOnUiThread(() -> openOnMainThread(call, url));
    }

    private void openOnMainThread(PluginCall call, String url) {
        if (pending != null) {
            call.reject("A workspace is already opening.");
            return;
        }
        try {
            if (launcher == null) launcher = new TwaLauncher(getActivity());
            if (launcher.getProviderPackage() == null) {
                launcher.destroy();
                launcher = null;
                call.reject("Enable or install an Android browser, then try again.");
                return;
            }
            pending = call;
            timeout = () -> finishOpen(call, false);
            handler.postDelayed(timeout, 15000);
            CustomTabColorSchemeParams colors = new CustomTabColorSchemeParams.Builder()
                .setToolbarColor(Color.rgb(32, 35, 30))
                .setNavigationBarColor(Color.rgb(32, 35, 30))
                .build();
            TrustedWebActivityIntentBuilder intent = new TrustedWebActivityIntentBuilder(Uri.parse(url))
                .setDefaultColorSchemeParams(colors);
            launcher.launch(intent, new QualityEnforcer(), null, () -> finishOpen(call, true));
        } catch (RuntimeException error) {
            if (pending == call) finishOpen(call, false);
            else call.reject("The workspace could not be opened. Check your browser and try again.");
        }
    }

    private void finishOpen(PluginCall call, boolean opened) {
        if (pending != call) return;
        if (timeout != null) handler.removeCallbacks(timeout);
        pending = null;
        timeout = null;
        if (opened) {
            call.resolve();
        } else {
            if (launcher != null) launcher.destroy();
            launcher = null;
            call.reject("The workspace could not be opened. Check your browser and try again.");
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (pending != null) finishOpen(pending, false);
        if (launcher != null) launcher.destroy();
        launcher = null;
        super.handleOnDestroy();
    }
}
