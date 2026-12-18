package com.marivell.editor;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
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
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "MarivellNative")
public class MarivellNativePlugin extends Plugin {

    private static final String LOG_TAG = "MarivellNative";
    private static final String IMAGE_MEDIA_DIRECTORY = "Marivell";
    private static final String EXPORT_CACHE_DIRECTORY = "marivell-exports";
    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();

    private static volatile MarivellNativePlugin activePlugin;
    private static volatile JSObject pendingInitialDocument;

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
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                String path = savePng(bytes, fileName);
                getActivity().runOnUiThread(() ->
                    Toast.makeText(getContext(), "Saved: Pictures/" + IMAGE_MEDIA_DIRECTORY + "/" + fileName, Toast.LENGTH_SHORT).show()
                );
                resolveAndRelease(call, new JSObject().put("exported", true).put("path", path));
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to export image: " + error.getMessage(), error);
            }
            return;
        }

        String html = call.getString("html", "");
        if (html == null || html.isEmpty()) {
            call.reject("Missing image data or HTML snapshot");
            return;
        }

        final String snapshotHtml = html;
        final int targetWidthPx = 1080;
        final int maxHeightPx = 16384;
        final AtomicBoolean finished = new AtomicBoolean(false);
        final Handler mainHandler = new Handler(Looper.getMainLooper());

        getActivity().runOnUiThread(() -> {
            try {
                WebView captureView = new WebView(getContext());
                captureView.getSettings().setJavaScriptEnabled(false);
                captureView.getSettings().setDomStorageEnabled(false);
                captureView.getSettings().setAllowFileAccess(false);
                captureView.getSettings().setUseWideViewPort(false);
                captureView.setInitialScale(200);
                captureView.measure(
                    View.MeasureSpec.makeMeasureSpec(targetWidthPx, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(100, View.MeasureSpec.EXACTLY)
                );
                captureView.layout(0, 0, targetWidthPx, 100);

                final WebViewClient bridgeClient = getBridge().getWebViewClient();
                captureView.setWebViewClient(new WebViewClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                        if (bridgeClient != null) {
                            return bridgeClient.shouldInterceptRequest(view, request);
                        }
                        return super.shouldInterceptRequest(view, request);
                    }

                    @Override
                    public void onPageFinished(WebView view, String url) {
                        if (!finished.compareAndSet(false, true)) {
                            return;
                        }
                        mainHandler.postDelayed(() -> {
                            Bitmap bitmap = null;
                            try {
                                @SuppressWarnings("deprecation")
                                float scale = view.getScale();
                                if (scale <= 0f) {
                                    scale = 2f;
                                }
                                int rawHeight = (int) Math.ceil(view.getContentHeight() * scale);
                                int targetHeightPx = Math.max(400, Math.min(maxHeightPx, rawHeight + 32));
                                view.measure(
                                    View.MeasureSpec.makeMeasureSpec(targetWidthPx, View.MeasureSpec.EXACTLY),
                                    View.MeasureSpec.makeMeasureSpec(targetHeightPx, View.MeasureSpec.EXACTLY)
                                );
                                view.layout(0, 0, targetWidthPx, targetHeightPx);

                                bitmap = Bitmap.createBitmap(targetWidthPx, targetHeightPx, Bitmap.Config.ARGB_8888);
                                Canvas canvas = new Canvas(bitmap);
                                view.draw(canvas);

                                final Bitmap readyBitmap = bitmap;
                                bitmap = null;
                                view.destroy();

                                new Thread(() -> {
                                    try {
                                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                                        readyBitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
                                        byte[] pngBytes = out.toByteArray();
                                        String path = savePng(pngBytes, fileName);
                                        mainHandler.post(() ->
                                            Toast.makeText(
                                                getContext(),
                                                "Saved: Pictures/" + IMAGE_MEDIA_DIRECTORY + "/" + fileName,
                                                Toast.LENGTH_SHORT
                                            ).show()
                                        );
                                        resolveAndRelease(
                                            call,
                                            new JSObject().put("exported", true).put("path", path)
                                        );
                                    } catch (Exception error) {
                                        rejectAndRelease(
                                            call,
                                            "Unable to save exported image: " + error.getMessage(),
                                            error
                                        );
                                    } finally {
                                        readyBitmap.recycle();
                                    }
                                }).start();
                            } catch (Exception error) {
                                if (bitmap != null) {
                                    bitmap.recycle();
                                }
                                view.destroy();
                                rejectAndRelease(call, "Unable to capture image: " + error.getMessage(), error);
                            }
                        }, 350);
                    }
                });

                captureView.loadDataWithBaseURL("https://localhost/", snapshotHtml, "text/html", "UTF-8", null);
            } catch (Exception error) {
                rejectAndRelease(call, "Unable to initialize image export: " + error.getMessage(), error);
            }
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
