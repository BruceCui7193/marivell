package com.marivell.editor;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;

public final class MarivellSafStorage {

    private static final String PREFS_NAME = "marivell_saf_prefs";
    private static final String KEY_ACTIVE_TREE_URI = "active_tree_uri";
    private static final String KEY_TREE_URIS = "tree_uris";
    private static final String URI_SEPARATOR = "\n";
    private static final String INTERNAL_IMAGE_DIR = "marivell-images";
    private static final int MAX_FOLDER_DEPTH = 4;

    public static volatile Uri activeTreeUri;

    private MarivellSafStorage() {}

    public static void takePersistablePermission(Context context, Uri uri, boolean write) {
        if (context == null || uri == null) {
            return;
        }

        int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
        if (write) {
            flags |= Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        }

        try {
            context.getContentResolver().takePersistableUriPermission(uri, flags);
        } catch (SecurityException ignored) {
            if (write) {
                try {
                    context.getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (SecurityException ignoredAgain) {}
            }
        }
    }

    public static String getDisplayName(Context context, Uri uri) {
        if (uri == null) {
            return "Untitled.md";
        }

        if (context != null) {
            try (
                Cursor cursor = context
                    .getContentResolver()
                    .query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)
            ) {
                if (cursor != null && cursor.moveToFirst()) {
                    int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (nameIndex >= 0) {
                        String displayName = cursor.getString(nameIndex);
                        if (displayName != null && !displayName.isEmpty()) {
                            return displayName;
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        String lastPathSegment = uri.getLastPathSegment();
        if (lastPathSegment != null && !lastPathSegment.isEmpty()) {
            return lastPathSegment;
        }
        return "Untitled.md";
    }

    public static String readText(Context context, Uri uri) throws IOException {
        if (context == null || uri == null) {
            throw new IOException("Missing document URI");
        }

        try (InputStream input = context.getContentResolver().openInputStream(uri)) {
            if (input == null) {
                throw new IOException("Unable to open document");
            }
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    public static void writeText(Context context, Uri uri, String content) throws IOException {
        if (context == null || uri == null) {
            throw new IOException("Missing document URI");
        }

        ContentResolver resolver = context.getContentResolver();
        OutputStream output = null;
        try {
            output = resolver.openOutputStream(uri, "wt");
        } catch (FileNotFoundException | IllegalArgumentException ignored) {}

        if (output == null) {
            output = resolver.openOutputStream(uri, "w");
        }
        if (output == null) {
            throw new IOException("Unable to open document for writing");
        }

        try (OutputStream stream = output) {
            stream.write((content == null ? "" : content).getBytes(StandardCharsets.UTF_8));
            stream.flush();
        }
    }

    public static List<JSObject> listMarkdownEntries(Context context, Uri treeUri) {
        List<JSObject> entries = new ArrayList<>();
        if (context == null || treeUri == null) {
            return entries;
        }

        rememberTreeUri(context, treeUri);
        DocumentFile root = DocumentFile.fromTreeUri(context, treeUri);
        if (root == null || !root.isDirectory()) {
            return entries;
        }

        collectMarkdownEntries("", root, 0, entries);
        Collections.sort(entries, (left, right) -> {
            String leftTitle = left.getString("title", "");
            String rightTitle = right.getString("title", "");
            return leftTitle.compareToIgnoreCase(rightTitle);
        });
        return entries;
    }

    public static JSObject saveImageBytes(
        Context context,
        byte[] bytes,
        String suggestedName,
        String currentDocPath,
        String destination
    ) throws IOException {
        if (context == null) {
            throw new IOException("Missing context");
        }

        byte[] imageBytes = bytes == null ? new byte[0] : bytes;
        String fileName = sanitizeFileName(suggestedName);
        String mimeType = inferMimeType(fileName, null);
        boolean saveAtDocumentRoot = "document".equalsIgnoreCase(destination);

        Uri documentUri = null;
        if (currentDocPath != null && !currentDocPath.trim().isEmpty()) {
            try {
                documentUri = Uri.parse(currentDocPath.trim());
            } catch (Exception ignored) {}
        }

        for (Uri treeUri : getTreeUris(context)) {
            try {
                DocumentFile root = DocumentFile.fromTreeUri(context, treeUri);
                if (root == null || !root.isDirectory()) {
                    continue;
                }

                DocumentFile baseDirectory = root;
                List<String> docDirSegments = relativeDirectorySegments(documentUri, treeUri);
                if (!docDirSegments.isEmpty()) {
                    DocumentFile resolvedDocDir = findDocumentBySegments(root, docDirSegments);
                    if (resolvedDocDir != null && resolvedDocDir.isDirectory()) {
                        baseDirectory = resolvedDocDir;
                    }
                }

                DocumentFile targetDirectory = baseDirectory;
                if (!saveAtDocumentRoot) {
                    targetDirectory = baseDirectory.findFile("assets");
                    if (targetDirectory == null) {
                        targetDirectory = baseDirectory.createDirectory("assets");
                    }
                    if (targetDirectory == null || !targetDirectory.isDirectory()) {
                        continue;
                    }
                    if (!"assets".equals(targetDirectory.getName())) {
                        continue;
                    }
                }

                String uniqueName = uniqueDocumentName(targetDirectory, fileName);
                DocumentFile created = targetDirectory.createFile(mimeType, uniqueName);
                if (created == null) {
                    continue;
                }

                try (OutputStream output = context.getContentResolver().openOutputStream(created.getUri(), "w")) {
                    if (output == null) {
                        throw new IOException("Unable to open image destination");
                    }
                    output.write(imageBytes);
                    output.flush();
                }

                String createdName = created.getName();
                if (createdName == null || createdName.isEmpty()) {
                    createdName = uniqueName;
                }
                String markdownPath = saveAtDocumentRoot ? "./" + createdName : "./assets/" + createdName;
                return new JSObject()
                    .put("markdownPath", markdownPath)
                    .put("absolutePath", created.getUri().toString())
                    .put("kind", "file");
            } catch (Exception ignored) {}
        }

        File imageDirectory = new File(context.getFilesDir(), INTERNAL_IMAGE_DIR);
        if (!imageDirectory.exists() && !imageDirectory.mkdirs()) {
            throw new IOException("Unable to create image directory");
        }

        File imageFile = uniqueInternalFile(imageDirectory, fileName);
        try (FileOutputStream output = new FileOutputStream(imageFile)) {
            output.write(imageBytes);
            output.flush();
        }

        String internalName = imageFile.getName();
        return new JSObject()
            .put(
                "markdownPath",
                "https://localhost/__marivell_asset__?file=" + Uri.encode(internalName)
            )
            .put("absolutePath", imageFile.getAbsolutePath())
            .put("kind", "file");
    }

    public static AssetStream openAssetStream(
        Context context,
        String docUriStr,
        String relSrc,
        String internalFileName
    ) {
        if (context == null) {
            return null;
        }

        if (internalFileName != null && !internalFileName.trim().isEmpty()) {
            String safeName = sanitizeInternalName(internalFileName);
            if (safeName == null) {
                return null;
            }
            File file = new File(new File(context.getFilesDir(), INTERNAL_IMAGE_DIR), safeName);
            if (!file.isFile()) {
                return null;
            }
            try {
                return new AssetStream(new FileInputStream(file), inferMimeType(safeName, null));
            } catch (FileNotFoundException ignored) {
                return null;
            }
        }

        String relativePath = normalizeRelativePath(relSrc);
        if (relativePath == null) {
            return null;
        }

        Uri documentUri = null;
        if (docUriStr != null && !docUriStr.isEmpty()) {
            try {
                documentUri = Uri.parse(docUriStr);
            } catch (Exception ignored) {}
        }

        for (Uri treeUri : getTreeUris(context)) {
            try {
                DocumentFile root = DocumentFile.fromTreeUri(context, treeUri);
                if (root == null || !root.isDirectory()) {
                    continue;
                }

                List<String> documentDirectory = relativeDirectorySegments(documentUri, treeUri);
                List<List<String>> candidates = new ArrayList<>();
                List<String> withDocumentDirectory = new ArrayList<>(documentDirectory);
                withDocumentDirectory.addAll(splitPath(relativePath));
                candidates.add(withDocumentDirectory);

                List<String> fromTreeRoot = splitPath(relativePath);
                if (!doesPathEqual(withDocumentDirectory, fromTreeRoot)) {
                    candidates.add(fromTreeRoot);
                }

                for (List<String> segments : candidates) {
                    DocumentFile file = findDocumentBySegments(root, segments);
                    if (file == null || !file.isFile()) {
                        continue;
                    }
                    try {
                        InputStream input = context.getContentResolver().openInputStream(file.getUri());
                        if (input != null) {
                            String mimeType = inferMimeType(
                                file.getName(),
                                context.getContentResolver().getType(file.getUri())
                            );
                            return new AssetStream(input, mimeType);
                        }
                    } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {
                // A revoked or unavailable tree should not prevent trying the remaining trees.
            }
        }

        return null;
    }

    private static void rememberTreeUri(Context context, Uri treeUri) {
        activeTreeUri = treeUri;
        SharedPreferences preferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        LinkedHashSet<String> uris = new LinkedHashSet<>();
        uris.add(treeUri.toString());

        String storedUris = preferences.getString(KEY_TREE_URIS, "");
        if (storedUris != null && !storedUris.isEmpty()) {
            for (String storedUri : storedUris.split(URI_SEPARATOR)) {
                if (!storedUri.isEmpty()) {
                    uris.add(storedUri);
                }
            }
        }

        StringBuilder serialized = new StringBuilder();
        for (String uri : uris) {
            if (serialized.length() > 0) {
                serialized.append(URI_SEPARATOR);
            }
            serialized.append(uri);
        }

        preferences
            .edit()
            .putString(KEY_ACTIVE_TREE_URI, treeUri.toString())
            .putString(KEY_TREE_URIS, serialized.toString())
            .apply();
    }

    private static List<Uri> getTreeUris(Context context) {
        LinkedHashSet<String> uriStrings = new LinkedHashSet<>();
        if (activeTreeUri != null) {
            uriStrings.add(activeTreeUri.toString());
        }

        if (context != null) {
            SharedPreferences preferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String active = preferences.getString(KEY_ACTIVE_TREE_URI, null);
            if (active != null && !active.isEmpty()) {
                uriStrings.add(active);
            }

            String storedUris = preferences.getString(KEY_TREE_URIS, "");
            if (storedUris != null && !storedUris.isEmpty()) {
                for (String storedUri : storedUris.split(URI_SEPARATOR)) {
                    if (!storedUri.isEmpty()) {
                        uriStrings.add(storedUri);
                    }
                }
            }
        }

        List<Uri> uris = new ArrayList<>();
        for (String uriString : uriStrings) {
            try {
                uris.add(Uri.parse(uriString));
            } catch (Exception ignored) {}
        }
        return uris;
    }

    private static void collectMarkdownEntries(
        String relativeParent,
        DocumentFile directory,
        int depth,
        List<JSObject> entries
    ) {
        if (directory == null || depth > MAX_FOLDER_DEPTH) {
            return;
        }

        DocumentFile[] files;
        try {
            files = directory.listFiles();
        } catch (Exception ignored) {
            return;
        }

        for (DocumentFile file : files) {
            if (file == null) {
                continue;
            }
            String name = file.getName();
            if (name == null || name.isEmpty()) {
                continue;
            }

            String childRelative = relativeParent.isEmpty() ? name : relativeParent + "/" + name;
            if (file.isDirectory()) {
                if (depth < MAX_FOLDER_DEPTH && !name.startsWith(".")) {
                    collectMarkdownEntries(childRelative, file, depth + 1, entries);
                }
                continue;
            }

            if (file.isFile() && isMarkdownFile(name)) {
                entries.add(
                    new JSObject()
                        .put("path", file.getUri().toString())
                        .put("title", childRelative)
                        .put("modifiedAt", file.lastModified())
                );
            }
        }
    }

    private static boolean isMarkdownFile(String name) {
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".mdx");
    }

    private static String sanitizeFileName(String suggestedName) {
        String name = suggestedName == null ? "" : suggestedName.trim();
        name = name.replace('\\', '/');
        int slash = name.lastIndexOf('/');
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }

        name = name.replaceAll("[\\x00-\\x1f<>:\"/\\\\|?*]", "_");
        name = name.replace("..", "_");
        if (name.isEmpty() || ".".equals(name)) {
            name = "image";
        }

        int dot = name.lastIndexOf('.');
        if (dot <= 0 || dot == name.length() - 1) {
            name += ".png";
        }
        return name;
    }

    private static String uniqueDocumentName(DocumentFile directory, String fileName) {
        if (directory.findFile(fileName) == null) {
            return fileName;
        }

        String timestamp = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        String candidate = appendNameSuffix(fileName, "-" + timestamp);
        int counter = 2;
        while (directory.findFile(candidate) != null) {
            candidate = appendNameSuffix(fileName, "-" + timestamp + "-" + counter);
            counter++;
        }
        return candidate;
    }

    private static File uniqueInternalFile(File directory, String fileName) {
        File candidate = new File(directory, fileName);
        if (!candidate.exists()) {
            return candidate;
        }

        String timestamp = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        candidate = new File(directory, appendNameSuffix(fileName, "-" + timestamp));
        int counter = 2;
        while (candidate.exists()) {
            candidate = new File(directory, appendNameSuffix(fileName, "-" + timestamp + "-" + counter));
            counter++;
        }
        return candidate;
    }

    private static String appendNameSuffix(String fileName, String suffix) {
        int dot = fileName.lastIndexOf('.');
        if (dot <= 0) {
            return fileName + suffix;
        }
        return fileName.substring(0, dot) + suffix + fileName.substring(dot);
    }

    private static String sanitizeInternalName(String name) {
        String normalized = name.replace('\\', '/');
        int slash = normalized.lastIndexOf('/');
        if (slash >= 0) {
            normalized = normalized.substring(slash + 1);
        }
        if (normalized.isEmpty() || normalized.contains("..") || normalized.indexOf('/') >= 0) {
            return null;
        }
        return normalized;
    }

    private static String normalizeRelativePath(String relSrc) {
        if (relSrc == null) {
            return null;
        }

        String normalized;
        try {
            normalized = Uri.decode(relSrc);
        } catch (Exception ignored) {
            normalized = relSrc;
        }
        normalized = normalized.trim().replace('\\', '/');

        int queryIndex = normalized.indexOf('?');
        if (queryIndex >= 0) {
            normalized = normalized.substring(0, queryIndex);
        }
        int fragmentIndex = normalized.indexOf('#');
        if (fragmentIndex >= 0) {
            normalized = normalized.substring(0, fragmentIndex);
        }
        while (normalized.startsWith("./")) {
            normalized = normalized.substring(2);
        }
        while (normalized.startsWith("/")) {
            normalized = normalized.substring(1);
        }

        List<String> segments = new ArrayList<>();
        for (String segment : normalized.split("/")) {
            if (segment.isEmpty() || ".".equals(segment)) {
                continue;
            }
            if ("..".equals(segment)) {
                return null;
            }
            segments.add(segment);
        }
        if (segments.isEmpty()) {
            return null;
        }
        return joinPath(segments);
    }

    private static List<String> relativeDirectorySegments(Uri documentUri, Uri treeUri) {
        List<String> result = new ArrayList<>();
        if (documentUri == null || treeUri == null) {
            return result;
        }

        String documentId = getDocumentId(documentUri);
        String treeId = getDocumentId(treeUri);
        if (documentId == null || treeId == null) {
            return result;
        }

        String treePrefix = treeId.endsWith("/") ? treeId : treeId + "/";
        if (!documentId.startsWith(treePrefix)) {
            return result;
        }

        String documentRelativePath = documentId.substring(treePrefix.length());
        int slash = documentRelativePath.lastIndexOf('/');
        String directory = slash >= 0 ? documentRelativePath.substring(0, slash) : "";
        return splitPath(directory);
    }

    private static String getDocumentId(Uri uri) {
        if (uri == null) {
            return null;
        }
        List<String> segments = uri.getPathSegments();
        if (segments.size() >= 4 && "tree".equals(segments.get(0)) && "document".equals(segments.get(2))) {
            return segments.get(3);
        }
        if (segments.size() >= 2) {
            String kind = segments.get(0);
            if ("document".equals(kind) || "tree".equals(kind)) {
                return segments.get(1);
            }
        }
        String last = uri.getLastPathSegment();
        if (last == null || last.isEmpty()) {
            return null;
        }
        try {
            return Uri.decode(last);
        } catch (Exception ignored) {
            return last;
        }
    }

    private static DocumentFile findDocumentBySegments(DocumentFile root, List<String> segments) {
        DocumentFile current = root;
        for (String segment : segments) {
            if (current == null || segment.isEmpty()) {
                return null;
            }
            current = current.findFile(segment);
        }
        return current;
    }

    private static List<String> splitPath(String path) {
        List<String> segments = new ArrayList<>();
        if (path == null) {
            return segments;
        }
        for (String segment : path.replace('\\', '/').split("/")) {
            if (!segment.isEmpty() && !".".equals(segment)) {
                segments.add(segment);
            }
        }
        return segments;
    }

    private static boolean doesPathEqual(List<String> left, List<String> right) {
        if (left.size() != right.size()) {
            return false;
        }
        for (int index = 0; index < left.size(); index++) {
            if (!left.get(index).equals(right.get(index))) {
                return false;
            }
        }
        return true;
    }

    private static String joinPath(List<String> segments) {
        StringBuilder result = new StringBuilder();
        for (String segment : segments) {
            if (result.length() > 0) {
                result.append('/');
            }
            result.append(segment);
        }
        return result.toString();
    }

    private static String inferMimeType(String fileName, String fallback) {
        String lower = fileName == null ? "" : fileName.toLowerCase(Locale.US);
        if (lower.endsWith(".png")) {
            return "image/png";
        }
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
            return "image/jpeg";
        }
        if (lower.endsWith(".webp")) {
            return "image/webp";
        }
        if (lower.endsWith(".gif")) {
            return "image/gif";
        }
        if (lower.endsWith(".svg")) {
            return "image/svg+xml";
        }
        if (lower.endsWith(".bmp")) {
            return "image/bmp";
        }
        if (lower.endsWith(".avif")) {
            return "image/avif";
        }
        return fallback == null || fallback.isEmpty() ? "application/octet-stream" : fallback;
    }

    public static final class AssetStream {

        private final InputStream inputStream;
        private final String mimeType;

        private AssetStream(InputStream inputStream, String mimeType) {
            this.inputStream = inputStream;
            this.mimeType = mimeType;
        }

        public InputStream getInputStream() {
            return inputStream;
        }

        public String getMimeType() {
            return mimeType;
        }
    }
}
