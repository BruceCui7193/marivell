package com.marivell.editor;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.Map;

public class MarivellWebViewClient extends BridgeWebViewClient {

    private static final String ASSET_PATH = "/__marivell_asset__";

    private final Context context;

    public MarivellWebViewClient(Bridge bridge, Context context) {
        super(bridge);
        this.context = context.getApplicationContext();
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri requestUri = request.getUrl();
        if (ASSET_PATH.equals(requestUri.getPath())) {
            String doc = requestUri.getQueryParameter("doc");
            String src = requestUri.getQueryParameter("src");
            String file = requestUri.getQueryParameter("file");
            MarivellSafStorage.AssetStream asset = MarivellSafStorage.openAssetStream(context, doc, src, file);

            if (asset != null) {
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-store");
                return new WebResourceResponse(
                    asset.getMimeType(),
                    null,
                    200,
                    "OK",
                    headers,
                    asset.getInputStream()
                );
            }

            return new WebResourceResponse(
                "text/plain",
                "utf-8",
                404,
                "Not Found",
                null,
                new ByteArrayInputStream(new byte[0])
            );
        }

        return super.shouldInterceptRequest(view, request);
    }
}
