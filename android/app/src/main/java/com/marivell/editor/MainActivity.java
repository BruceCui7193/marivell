package com.marivell.editor;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private Intent lastHandledIntent;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        WebView.enableSlowWholeDocumentDraw();
        registerPlugin(MarivellNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        this.bridge.setWebViewClient(new MarivellWebViewClient(this.bridge, this));
        handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null || intent == lastHandledIntent) {
            return;
        }
        lastHandledIntent = intent;

        String action = intent.getAction();
        Uri documentUri = null;

        if (Intent.ACTION_VIEW.equals(action)) {
            documentUri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            documentUri = getParcelableStreamExtra(intent);
            if (documentUri == null) {
                ClipData clipData = intent.getClipData();
                if (clipData != null && clipData.getItemCount() > 0) {
                    documentUri = clipData.getItemAt(0).getUri();
                }
            }
        }

        if (documentUri != null) {
            MarivellNativePlugin.deliverOpenedDocument(this, documentUri);
        }
    }

    @SuppressWarnings("deprecation")
    private Uri getParcelableStreamExtra(Intent intent) {
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }
}
