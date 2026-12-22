package com.marivell.editor;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

@CapacitorPlugin(name = "MarivellNative")
public class MarivellNativePlugin extends Plugin {

    private static final String LOG_TAG = "MarivellNative";
    private static final String IMAGE_MEDIA_DIRECTORY = "Marivell";
    private static final String EXPORT_CACHE_DIRECTORY = "marivell-exports";
    private static final String SHARE_CACHE_DIRECTORY = "marivell-share";
    private static final int CAPTURE_WIDTH_PX = 1080;
    private static final int CAPTURE_MAX_HEIGHT_PX = 16384;
    private static final int CAPTURE_TILE_HEIGHT_PX = 1600;
    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicLong VISUAL_STATE_REQUEST_ID = new AtomicLong();

    private static volatile MarivellNativePlugin activePlugin;
    private static volatile JSObject pendingInitialDocument;

    private interface PngCaptureCallback {
        void onComplete(byte[] pngBytes, Exception error);
    }

    @Override
    public void load() {
        activePlugin = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activePlugin == this) {
            activePlugin = null;
        }
    }

    public static void deliverOpenedDocument(Context context, Uri uri) {
        if (context == null || uri == null) {
            return;
        }

        final Context appContext = context.getApplicationContext();
        IO_EXECUTOR.execute(() -> {
            try {
                MarivellSafStorage.takePersistablePermission(appContext, uri, true);
                String markdown = MarivellSafStorage.readText(appContext, uri);
                String title = MarivellSafStorage.getDisplayName(appContext, uri);
                JSObject payload = new JSObject()
                    .put("path", uri.toString())
                    .put("title", title)
                    .put("markdown", markdown);

                synchronized (MarivellNativePlugin.class) {
                    pendingInitialDocument = payload;
                }

                MarivellNativePlugin plugin = activePlugin;
                if (plugin != null) {
                    plugin.notifyListeners("documentOpened", payload, true);
                }
            } catch (Exception error) {
                Log.e(LOG_TAG, "Unable to open incoming document", error);
            }
        });
    }

    @PluginMethod
    public void openDocument(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(
            Intent.EXTRA_MIME_TYPES,
            new String[] { "text/markdown", "text/plain", "text/*", "application/octet-stream" }
        );
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handleOpenDocumentResult");
    }

    @ActivityCallback
    private void handleOpenDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            resolveAndRelease(call, new JSObject().put("cancelled", true));
            return;
        }

        Uri uri = result.getData().getData();
        if (uri == null) {
            rejectAndRelease(call, "No document selected");
            return;
        }

        final Context context = getContext().getApplicationContext();
        IO_EXECUTOR.execute(() -> {
            try {
                MarivellSafStorage.takePersistablePermission(context, uri, true);
                String markdown = MarivellSafStorage.readText(context, uri);
                JSObject payload = new JSObject()
                    .put("cancelled", false)
                    .put("path", uri.toString())
                    .put("title", MarivellSafStorage.getDisplayName(context, uri))
                    .put("markdown", markdown);
                resolveAndRelease(call, payload);
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to open document: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void openDocumentPath(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            call.reject("Missing document path");
            return;
        }

        try {
            Uri uri = Uri.parse(path);
            resolveAndRelease(
                call,
                documentPayload(path, uri, MarivellSafStorage.readText(getContext(), uri))
            );
        } catch (Exception error) {
            rejectAndRelease(call, "Unable to open document: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void openFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION |
            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handleOpenFolderResult");
    }

    @ActivityCallback
    private void handleOpenFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            resolveAndRelease(call, new JSObject().put("cancelled", true));
            return;
        }

        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            rejectAndRelease(call, "No folder selected");
            return;
        }

        final Context context = getContext().getApplicationContext();
        IO_EXECUTOR.execute(() -> {
            try {
                MarivellSafStorage.takePersistablePermission(context, treeUri, true);
                List<JSObject> entries = MarivellSafStorage.listMarkdownEntries(context, treeUri);
                resolveAndRelease(
                    call,
                    new JSObject()
                        .put("cancelled", false)
                        .put("path", treeUri.toString())
                        .put("entries", new JSArray(entries))
                );
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to open folder: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void readFolder(PluginCall call) {
        String folderPath = call.getString("folderPath");
        if (folderPath == null || folderPath.isEmpty()) {
            call.reject("Missing folder path");
            return;
        }

        try {
            Uri treeUri = Uri.parse(folderPath);
            List<JSObject> entries = MarivellSafStorage.listMarkdownEntries(getContext(), treeUri);
            resolveAndRelease(
                call,
                new JSObject().put("path", folderPath).put("entries", new JSArray(entries))
            );
        } catch (Exception error) {
            rejectAndRelease(call, "Unable to read folder: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void saveDocument(PluginCall call) {
        String path = call.getString("path");
        String markdown = call.getString("markdown", "");
        String suggestedName = call.getString("suggestedName", "Untitled.md");

        if (path != null && !path.isEmpty() && path.startsWith("content://")) {
            try {
                Uri uri = Uri.parse(path);
                MarivellSafStorage.writeText(getContext(), uri, markdown);
                resolveAndRelease(call, documentPayload(path, uri, markdown));
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to save document: " + error.getMessage(), error);
            }
            return;
        }

        startSaveDocument(call, markdown, suggestedName == null ? "Untitled.md" : suggestedName);
    }

    @PluginMethod
    public void saveDocumentAs(PluginCall call) {
        String markdown = call.getString("markdown", "");
        String suggestedName = call.getString("suggestedName", "Untitled.md");
        startSaveDocument(call, markdown, suggestedName == null ? "Untitled.md" : suggestedName);
    }

    private void startSaveDocument(PluginCall call, String markdown, String suggestedName) {
        String title = ensureMarkdownExtension(suggestedName);
        call.getData().put("markdown", markdown).put("suggestedName", title);

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("text/markdown");
        intent.putExtra(Intent.EXTRA_TITLE, title);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handleSaveDocumentResult");
    }

    @ActivityCallback
    private void handleSaveDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            resolveAndRelease(call, new JSObject().put("cancelled", true));
            return;
        }

        Uri uri = result.getData().getData();
        if (uri == null) {
            rejectAndRelease(call, "No save destination selected");
            return;
        }

        final Context context = getContext().getApplicationContext();
        final String markdown = call.getString("markdown", "");
        IO_EXECUTOR.execute(() -> {
            try {
                MarivellSafStorage.writeText(context, uri, markdown);
                MarivellSafStorage.takePersistablePermission(context, uri, true);
                JSObject payload = new JSObject()
                    .put("cancelled", false)
                    .put("path", uri.toString())
                    .put("title", MarivellSafStorage.getDisplayName(context, uri))
                    .put("markdown", markdown);
                resolveAndRelease(call, payload);
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to save document: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void saveImage(PluginCall call) {
        String base64 = stripDataUriPrefix(call.getString("base64", ""));
        if (base64.isEmpty()) {
            call.reject("Missing image data");
            return;
        }

        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            JSObject result = MarivellSafStorage.saveImageBytes(
                getContext(),
                bytes,
                call.getString("suggestedName", "image.png"),
                call.getString("currentPath", ""),
                call.getString("destination", "assets")
            );
            resolveAndRelease(call, result);
        } catch (Exception error) {
            rejectAndRelease(call, "Unable to save image: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("Missing URL");
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            resolveAndRelease(call, new JSObject());
        } catch (ActivityNotFoundException error) {
            rejectAndRelease(call, "No application can open this URL", error);
        } catch (Exception error) {
            rejectAndRelease(call, "Unable to open URL: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void exportAsPdf(PluginCall call) {
        String title = call.getString("title", "Marivell Document");
        if (title == null || title.isEmpty()) {
            title = "Marivell Document";
        }
        final String printTitle = title;

        getActivity().runOnUiThread(() -> {
            try {
                if (getBridge().getWebView() == null) {
                    throw new IllegalStateException("WebView is not available");
                }
                PrintManager printManager = (PrintManager) getContext().getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) {
                    throw new IllegalStateException("Print service is not available");
                }
                printManager.print(
                    printTitle,
                    getBridge().getWebView().createPrintDocumentAdapter(printTitle),
                    new PrintAttributes.Builder().build()
                );
                resolveAndRelease(call, new JSObject().put("exported", true));
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to export PDF: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void exportAsImage(PluginCall call) {
        String base64 = stripDataUriPrefix(call.getString("base64", ""));
        String fileName = imageExportFileName(call.getString("title", "Marivell"));
        if (!base64.isEmpty()) {
            final byte[] providedBytes;
            try {
                providedBytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to export image: " + error.getMessage(), error);
                return;
            }
            saveExportedPng(call, providedBytes, fileName, true);
            return;
        }

        String html = call.getString("html", "");
        if (html == null || html.isEmpty()) {
            call.reject("Missing image data or HTML snapshot");
            return;
        }

        captureHtmlToPngBytes(call, html, (pngBytes, error) -> {
            if (error != null) {
                rejectAndRelease(call, "Unable to export image: " + error.getMessage(), error);
                return;
            }
            saveExportedPng(call, pngBytes, fileName, true);
        });
    }

    @PluginMethod
    public void shareDocument(PluginCall call) {
        String title = call.getString("title", "Marivell");
        if (title == null || title.trim().isEmpty()) {
            title = "Marivell";
        }
        final String safeTitle = title.trim();
        final String markdown = call.getString("markdown", "");
        final String html = call.getString("html", "");
        final String format = call.getString("format", "markdown");
        final Context context = getContext().getApplicationContext();
        final boolean useHtml = "html".equals(format) && html != null && !html.isEmpty();
        final String extension = useHtml ? ".html" : ".md";
        final String mimeType = useHtml ? "text/html" : "text/markdown";
        final String safeName = safeFileBaseName(safeTitle, "Marivell")
            .replaceFirst("(?i)\\.(?:md|markdown|html|htm)$", "");
        final String shareFileName = (safeName.isEmpty() ? "Marivell" : safeName) + extension;
        final String content = useHtml ? html : (markdown == null ? "" : markdown);

        IO_EXECUTOR.execute(() -> {
            try {
                File shareDirectory = getShareDirectory(context);
                cleanupStaleShareFiles(shareDirectory);
                File file = uniqueExportFile(shareDirectory, shareFileName);
                try (FileOutputStream output = new FileOutputStream(file)) {
                    output.write(content.getBytes(StandardCharsets.UTF_8));
                    output.flush();
                }

                Uri uri = FileProvider.getUriForFile(
                    context,
                    context.getPackageName() + ".fileprovider",
                    file
                );
                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(mimeType);
                shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
                shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeTitle);
                if (!useHtml && markdown != null && markdown.length() <= 100000) {
                    shareIntent.putExtra(Intent.EXTRA_TEXT, markdown);
                }
                shareIntent.setClipData(ClipData.newRawUri(safeTitle, uri));
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                grantReadUriPermission(context, shareIntent, uri);

                launchShareChooser(context, shareIntent, safeTitle, call, file);
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to share document: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void shareImage(PluginCall call) {
        String title = call.getString("title", "Marivell");
        if (title == null || title.trim().isEmpty()) {
            title = "Marivell";
        }
        final String safeTitle = title.trim();
        final String base64 = stripDataUriPrefix(call.getString("base64", ""));
        final String html = call.getString("html", "");
        final String fileName = imageExportFileName(safeTitle);

        if (!base64.isEmpty()) {
            final byte[] bytes;
            try {
                bytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to share image: " + error.getMessage(), error);
                return;
            }
            IO_EXECUTOR.execute(() -> sharePngBytes(call, bytes, fileName, safeTitle, getContext().getApplicationContext()));
            return;
        }

        if (html == null || html.isEmpty()) {
            call.reject("Missing image data or HTML snapshot");
            return;
        }

        captureHtmlToPngBytes(call, html, (pngBytes, error) -> {
            if (error != null) {
                rejectAndRelease(call, "Unable to share image: " + error.getMessage(), error);
                return;
            }
            IO_EXECUTOR.execute(() ->
                sharePngBytes(call, pngBytes, fileName, safeTitle, getContext().getApplicationContext())
            );
        });
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        resolveAndRelease(
            call,
            new JSObject()
                .put("name", "Marivell")
                .put("version", BuildConfig.VERSION_NAME)
                .put("platform", "android")
        );
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        String requestedTheme = call.getString("theme", "system");
        final String theme;
        if ("light".equals(requestedTheme) || "dark".equals(requestedTheme)) {
            theme = requestedTheme;
        } else {
            theme = "system";
        }

        getActivity().runOnUiThread(() -> {
            try {
                Activity activity = getActivity();
                if (activity == null) {
                    resolveAndRelease(call, new JSObject());
                    return;
                }
                boolean isNightMode =
                    (getContext().getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) ==
                    Configuration.UI_MODE_NIGHT_YES;
                boolean lightBars = "light".equals(theme) || ("system".equals(theme) && !isNightMode);

                Window window = activity.getWindow();
                View decorView = window.getDecorView();
                WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
                controller.setAppearanceLightStatusBars(lightBars);
                controller.setAppearanceLightNavigationBars(lightBars);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    window.setNavigationBarContrastEnforced(false);
                }
                decorView.post(() -> {
                    WindowInsetsControllerCompat delayed = WindowCompat.getInsetsController(window, decorView);
                    delayed.setAppearanceLightStatusBars(lightBars);
                    delayed.setAppearanceLightNavigationBars(lightBars);
                });
                resolveAndRelease(call, new JSObject().put("lightBars", lightBars));
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to update theme: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void getInitialDocument(PluginCall call) {
        JSObject document;
        synchronized (MarivellNativePlugin.class) {
            document = pendingInitialDocument;
            pendingInitialDocument = null;
        }
        resolveAndRelease(call, new JSObject().put("document", document));
    }

    @PluginMethod
    public void readClipboard(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                ClipboardManager clipboard =
                    (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                String text = "";
                String html = "";
                if (clipboard != null && clipboard.hasPrimaryClip()) {
                    ClipData clip = clipboard.getPrimaryClip();
                    if (clip != null && clip.getItemCount() > 0) {
                        ClipData.Item item = clip.getItemAt(0);
                        if (item != null) {
                            CharSequence coerced = item.coerceToText(getContext());
                            if (coerced != null) {
                                text = coerced.toString();
                            }
                            String itemHtml = item.getHtmlText();
                            if (itemHtml != null) {
                                html = itemHtml;
                            }
                        }
                    }
                }
                resolveAndRelease(call, new JSObject().put("text", text).put("html", html));
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to read clipboard: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void writeClipboard(PluginCall call) {
        final String text = call.getString("text", "");
        final String html = call.getString("html", "");
        getActivity().runOnUiThread(() -> {
            try {
                ClipboardManager clipboard =
                    (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard == null) {
                    rejectAndRelease(call, "Clipboard service unavailable");
                    return;
                }
                ClipData clip = (html != null && !html.isEmpty())
                    ? ClipData.newHtmlText("Marivell", text == null ? "" : text, html)
                    : ClipData.newPlainText("Marivell", text == null ? "" : text);
                clipboard.setPrimaryClip(clip);
                resolveAndRelease(call, new JSObject().put("written", true));
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to write clipboard: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void minimizeApp(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                Activity activity = getActivity();
                resolveAndRelease(call, new JSObject());
                if (activity != null) {
                    activity.moveTaskToBack(true);
                }
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to minimize app: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void exitApp(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                Activity activity = getActivity();
                resolveAndRelease(call, new JSObject());
                if (activity != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        activity.finishAndRemoveTask();
                    } else {
                        activity.finishAffinity();
                    }
                }
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to exit app: " + error.getMessage(), error);
            }
        });
    }

    private JSObject documentPayload(String path, Uri uri, String markdown) {
        return new JSObject()
            .put("cancelled", false)
            .put("path", path)
            .put("title", MarivellSafStorage.getDisplayName(getContext(), uri))
            .put("markdown", markdown);
    }

    private void captureHtmlToPngBytes(PluginCall call, String html, PngCaptureCallback callback) {
        Activity activity = getActivity();
        if (activity == null) {
            callback.onComplete(null, new IllegalStateException("Activity is not available"));
            return;
        }

        final String snapshotHtml = html;
        final AtomicBoolean pageFinished = new AtomicBoolean(false);
        final Handler mainHandler = new Handler(Looper.getMainLooper());

        activity.runOnUiThread(() -> {
            WebView captureView = null;
            try {
                captureView = new WebView(getContext());
                captureView.setVerticalScrollBarEnabled(false);
                captureView.setHorizontalScrollBarEnabled(false);
                captureView.setOverScrollMode(View.OVER_SCROLL_NEVER);
                captureView.getSettings().setJavaScriptEnabled(false);
                captureView.getSettings().setDomStorageEnabled(false);
                captureView.getSettings().setAllowFileAccess(false);
                captureView.getSettings().setUseWideViewPort(false);
                captureView.setInitialScale(200);
                measureAndLayoutCaptureView(captureView, CAPTURE_WIDTH_PX, CAPTURE_TILE_HEIGHT_PX);

                final WebView view = captureView;
                final WebViewClient bridgeClient = getBridge().getWebViewClient();
                view.setWebViewClient(new WebViewClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(
                        WebView webView,
                        WebResourceRequest request
                    ) {
                        if (bridgeClient != null) {
                            return bridgeClient.shouldInterceptRequest(webView, request);
                        }
                        return super.shouldInterceptRequest(webView, request);
                    }

                    @Override
                    public void onPageFinished(WebView finishedView, String url) {
                        if (!pageFinished.compareAndSet(false, true)) {
                            return;
                        }
                        mainHandler.postDelayed(
                            () -> captureFinishedPage(finishedView, callback),
                            320
                        );
                    }
                });

                view.loadDataWithBaseURL(
                    "https://localhost/",
                    snapshotHtml,
                    "text/html",
                    "UTF-8",
                    null
                );
            } catch (Exception error) {
                if (captureView != null) {
                    captureView.destroy();
                }
                callback.onComplete(null, error);
            }
        });
    }

    private void captureFinishedPage(WebView view, PngCaptureCallback callback) {
        Bitmap destination = null;
        try {
            @SuppressWarnings("deprecation")
            float scale = view.getScale();
            if (scale <= 0f) {
                scale = 2f;
            }
            int rawHeight = (int) Math.ceil(view.getContentHeight() * scale);
            int targetHeightPx = Math.max(
                400,
                Math.min(CAPTURE_MAX_HEIGHT_PX, rawHeight)
            );

            if (targetHeightPx <= CAPTURE_TILE_HEIGHT_PX) {
                measureAndLayoutCaptureView(view, CAPTURE_WIDTH_PX, targetHeightPx);
                destination = Bitmap.createBitmap(
                    CAPTURE_WIDTH_PX,
                    targetHeightPx,
                    Bitmap.Config.ARGB_8888
                );
                view.draw(new Canvas(destination));
                view.destroy();
                finishPngCapture(destination, callback);
                return;
            }

            measureAndLayoutCaptureView(view, CAPTURE_WIDTH_PX, CAPTURE_TILE_HEIGHT_PX);
            destination = Bitmap.createBitmap(
                CAPTURE_WIDTH_PX,
                targetHeightPx,
                Bitmap.Config.ARGB_8888
            );
            int maxScrollY = Math.max(0, rawHeight - CAPTURE_TILE_HEIGHT_PX);
            captureTile(
                view,
                new Canvas(destination),
                destination,
                targetHeightPx,
                maxScrollY,
                0,
                callback
            );
        } catch (Exception error) {
            if (destination != null) {
                destination.recycle();
            }
            view.destroy();
            callback.onComplete(null, error);
        }
    }

    private void captureTile(
        WebView view,
        Canvas destinationCanvas,
        Bitmap destination,
        int targetHeightPx,
        int maxScrollY,
        int offsetY,
        PngCaptureCallback callback
    ) {
        final int sliceHeight = Math.min(
            CAPTURE_TILE_HEIGHT_PX,
            targetHeightPx - offsetY
        );
        final int requestedScrollY = Math.min(offsetY, maxScrollY);
        view.scrollTo(0, requestedScrollY);
        final int actualScrollY = Math.min(view.getScrollY(), maxScrollY);
        final AtomicBoolean tileSettled = new AtomicBoolean(false);
        final Handler mainHandler = new Handler(Looper.getMainLooper());

        final Runnable finishTile = () -> {
            if (!tileSettled.compareAndSet(false, true)) {
                return;
            }

            Bitmap tile = null;
            try {
                tile = Bitmap.createBitmap(
                    CAPTURE_WIDTH_PX,
                    CAPTURE_TILE_HEIGHT_PX,
                    Bitmap.Config.ARGB_8888
                );
                Canvas tileCanvas = new Canvas(tile);
                tileCanvas.translate(0, -actualScrollY);
                view.draw(tileCanvas);

                int destinationTop = Math.max(actualScrollY, offsetY);
                int destinationBottom = Math.min(
                    offsetY + sliceHeight,
                    actualScrollY + CAPTURE_TILE_HEIGHT_PX
                );
                int copyHeight = destinationBottom - destinationTop;
                if (copyHeight > 0) {
                    int sourceTop = destinationTop - actualScrollY;
                    Rect sourceRect = new Rect(
                        0,
                        sourceTop,
                        CAPTURE_WIDTH_PX,
                        sourceTop + copyHeight
                    );
                    Rect destinationRect = new Rect(
                        0,
                        destinationTop,
                        CAPTURE_WIDTH_PX,
                        destinationBottom
                    );
                    destinationCanvas.drawBitmap(tile, sourceRect, destinationRect, null);
                }

                int nextOffsetY = offsetY + CAPTURE_TILE_HEIGHT_PX;
                if (nextOffsetY >= targetHeightPx) {
                    view.destroy();
                    finishPngCapture(destination, callback);
                } else {
                    captureTile(
                        view,
                        destinationCanvas,
                        destination,
                        targetHeightPx,
                        maxScrollY,
                        nextOffsetY,
                        callback
                    );
                }
            } catch (Exception error) {
                view.destroy();
                destination.recycle();
                callback.onComplete(null, error);
            } finally {
                if (tile != null) {
                    tile.recycle();
                }
            }
        };

        mainHandler.postDelayed(finishTile, 40);
        try {
            view.postVisualStateCallback(
                VISUAL_STATE_REQUEST_ID.incrementAndGet(),
                new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        finishTile.run();
                    }
                }
            );
        } catch (Exception error) {
            mainHandler.removeCallbacks(finishTile);
            if (tileSettled.compareAndSet(false, true)) {
                view.destroy();
                destination.recycle();
                callback.onComplete(null, error);
            }
        }
    }

    private void finishPngCapture(Bitmap bitmap, PngCaptureCallback callback) {
        IO_EXECUTOR.execute(() -> {
            try (ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) {
                    throw new IOException("Unable to encode PNG");
                }
                callback.onComplete(output.toByteArray(), null);
            } catch (Exception error) {
                callback.onComplete(null, error);
            } finally {
                bitmap.recycle();
            }
        });
    }

    private void saveExportedPng(
        PluginCall call,
        byte[] bytes,
        String fileName,
        boolean showToast
    ) {
        IO_EXECUTOR.execute(() -> {
            try {
                String path = savePng(bytes, fileName);
                if (showToast) {
                    new Handler(Looper.getMainLooper()).post(() ->
                        Toast.makeText(
                            getContext(),
                            "Saved: Pictures/" + IMAGE_MEDIA_DIRECTORY + "/" + fileName,
                            Toast.LENGTH_SHORT
                        ).show()
                    );
                }
                resolveAndRelease(call, new JSObject().put("exported", true).put("path", path));
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to save exported image: " + error.getMessage(), error);
            }
        });
    }

    private void sharePngBytes(
        PluginCall call,
        byte[] bytes,
        String fileName,
        String safeTitle,
        Context context
    ) {
        try {
            File shareDirectory = getShareDirectory(context);
            cleanupStaleShareFiles(shareDirectory);
            File file = uniqueExportFile(shareDirectory, fileName);
            try (FileOutputStream output = new FileOutputStream(file)) {
                output.write(bytes);
                output.flush();
            }

            Uri uri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                file
            );
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("image/png");
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeTitle);
            shareIntent.setClipData(ClipData.newRawUri(safeTitle, uri));
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            grantReadUriPermission(context, shareIntent, uri);

            launchShareChooser(context, shareIntent, safeTitle, call, file);
        } catch (Exception error) {
            rejectAndRelease(call, "Unable to share image: " + error.getMessage(), error);
        }
    }

    private void launchShareChooser(
        Context context,
        Intent shareIntent,
        String safeTitle,
        PluginCall call,
        File file
    ) {
        new Handler(Looper.getMainLooper()).post(() -> {
            Activity activity = getActivity();
            if (activity == null) {
                rejectAndRelease(call, "Activity is not available");
                return;
            }
            try {
                Intent chooser = Intent.createChooser(shareIntent, safeTitle);
                activity.startActivity(chooser);
                resolveAndRelease(
                    call,
                    new JSObject()
                        .put("shared", true)
                        .put("path", file.getAbsolutePath())
                );
            } catch (ActivityNotFoundException error) {
                rejectAndRelease(call, "No application can share this file", error);
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to launch share chooser: " + error.getMessage(), error);
            }
        });
    }

    private static void grantReadUriPermission(Context context, Intent intent, Uri uri) {
        List<ResolveInfo> targets = context
            .getPackageManager()
            .queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY);
        for (ResolveInfo target : targets) {
            if (target.activityInfo != null) {
                context.grantUriPermission(
                    target.activityInfo.packageName,
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                );
            }
        }
    }

    private static File getShareDirectory(Context context) throws IOException {
        File shareDirectory = new File(context.getCacheDir(), SHARE_CACHE_DIRECTORY);
        if (!shareDirectory.exists() && !shareDirectory.mkdirs() && !shareDirectory.isDirectory()) {
            throw new IOException("Unable to create share directory");
        }
        return shareDirectory;
    }

    private static void cleanupStaleShareFiles(File shareDirectory) {
        File[] files = shareDirectory.listFiles();
        if (files == null) {
            return;
        }
        long cutoff = System.currentTimeMillis() - 24L * 60L * 60L * 1000L;
        for (File file : files) {
            if (file.isFile() && file.lastModified() < cutoff && !file.delete()) {
                Log.w(LOG_TAG, "Unable to delete stale share file: " + file.getName());
            }
        }
    }

    private static void measureAndLayoutCaptureView(WebView view, int width, int height) {
        view.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY)
        );
        view.layout(0, 0, width, height);
    }

    private void resolveAndRelease(PluginCall call, JSObject result) {
        if (call == null) {
            return;
        }
        call.resolve(result);
        getBridge().releaseCall(call);
    }

    private void rejectAndRelease(PluginCall call, String message) {
        rejectAndRelease(call, message, null);
    }

    private void rejectAndRelease(PluginCall call, String message, Exception error) {
        if (call == null) {
            return;
        }
        call.reject(message, error);
        getBridge().releaseCall(call);
    }

    private static String stripDataUriPrefix(String base64) {
        if (base64 == null) {
            return "";
        }
        String value = base64.trim();
        if (value.startsWith("data:image/")) {
            int comma = value.indexOf(',');
            if (comma >= 0) {
                return value.substring(comma + 1);
            }
        }
        return value;
    }

    private static String ensureMarkdownExtension(String suggestedName) {
        String title = suggestedName == null ? "" : suggestedName.trim();
        if (title.isEmpty()) {
            title = "Untitled.md";
        }
        if (!title.toLowerCase(Locale.US).endsWith(".md")) {
            title += ".md";
        }
        return title;
    }

    private static String imageExportFileName(String title) {
        String name = title == null ? "Marivell" : title.trim();
        name = name.replace('\\', '/');
        int slash = name.lastIndexOf('/');
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        name = name.replaceAll("[\\x00-\\x1f<>:\"/\\\\|?*]", "_");
        if (name.isEmpty()) {
            name = "Marivell";
        }
        if (!name.toLowerCase(Locale.US).endsWith(".png")) {
            name += ".png";
        }
        return name;
    }

    private static String safeFileBaseName(String title, String fallback) {
        String name = title == null ? "" : title.trim();
        name = name.replace('\\', '/');
        int slash = name.lastIndexOf('/');
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        name = name.replaceAll("[\\x00-\\x1f<>:\"/\\\\|?*]", "_");
        if (name.isEmpty() || ".".equals(name) || "..".equals(name)) {
            return fallback;
        }
        return name;
    }

    private String savePng(byte[] bytes, String fileName) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, fileName);
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
            values.put(
                MediaStore.Images.Media.RELATIVE_PATH,
                Environment.DIRECTORY_PICTURES + "/" + IMAGE_MEDIA_DIRECTORY
            );
            values.put(MediaStore.Images.Media.IS_PENDING, 1);

            Uri uri = null;
            try {
                uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    throw new IOException("Unable to create MediaStore entry");
                }
                try (OutputStream output = resolver.openOutputStream(uri)) {
                    if (output == null) {
                        throw new IOException("Unable to open MediaStore image");
                    }
                    output.write(bytes);
                    output.flush();
                }

                ContentValues completed = new ContentValues();
                completed.put(MediaStore.Images.Media.IS_PENDING, 0);
                resolver.update(uri, completed, null, null);
                return uri.toString();
            } catch (Exception error) {
                if (uri != null) {
                    resolver.delete(uri, null, null);
                }
            }
        }

        File exportDirectory = new File(getContext().getCacheDir(), EXPORT_CACHE_DIRECTORY);
        if (!exportDirectory.exists() && !exportDirectory.mkdirs()) {
            throw new IOException("Unable to create export directory");
        }

        File file = uniqueExportFile(exportDirectory, fileName);
        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(bytes);
            output.flush();
        }
        return file.getAbsolutePath();
    }

    private static File uniqueExportFile(File directory, String fileName) {
        File candidate = new File(directory, fileName);
        if (!candidate.exists()) {
            return candidate;
        }

        String timestamp = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        int dot = fileName.lastIndexOf('.');
        String base = dot > 0 ? fileName.substring(0, dot) : fileName;
        String extension = dot > 0 ? fileName.substring(dot) : "";
        candidate = new File(directory, base + "-" + timestamp + extension);
        int counter = 2;
        while (candidate.exists()) {
            candidate = new File(directory, base + "-" + timestamp + "-" + counter + extension);
            counter++;
        }
        return candidate;
    }
}
