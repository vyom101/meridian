package com.jasondsouza.placement;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PlacementBrowserPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
