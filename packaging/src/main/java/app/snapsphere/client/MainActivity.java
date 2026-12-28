package app.snapsphere.client;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;

public final class MainActivity extends Activity {
    private WebView web;
    private PermissionRequest camera;
    private void finishCamera(boolean allowed) {
        PermissionRequest request = camera;
        camera = null;
        if (request == null) return;
        Uri current = Uri.parse(String.valueOf(web.getUrl()));
        if (allowed && "https".equals(current.getScheme()) && server.equals(current.getAuthority()))
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else request.deny();
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == 2) finishCamera(results.length == 1 &&
            results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED);
    }
    private String server;
    private ValueCallback<Uri[]> pending;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!"https".equals(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null)
                    return true;
                if (!request.isForMainFrame()) return false;
                if (server == null && "external".equals(url.getFragment()) &&
                        "file:///android_asset/connect.html".equals(view.getUrl())) {
                    Intent browser = new Intent(Intent.ACTION_VIEW, url.buildUpon().fragment(null).build());
                    try { startActivity(browser); }
                    catch (android.content.ActivityNotFoundException e) {
                        android.widget.Toast.makeText(MainActivity.this, "Install a web browser to continue", android.widget.Toast.LENGTH_SHORT).show();
                    }
                    return true;
                }
                if (server == null) server = url.getAuthority();
                return !server.equals(url.getAuthority());
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                Uri origin = request.getOrigin();
                if (server == null || !"https".equals(origin.getScheme()) ||
                    !server.equals(origin.getAuthority()) || camera != null ||
                    !java.util.Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    request.deny();
                    return;
                }
                camera = request;
                if (checkSelfPermission(android.Manifest.permission.CAMERA) ==
                        android.content.pm.PackageManager.PERMISSION_GRANTED) finishCamera(true);
                else requestPermissions(new String[]{android.Manifest.permission.CAMERA}, 2);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (camera == request) camera = null;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result,
                                                       FileChooserParams params) {
                if (pending != null) pending.onReceiveValue(null);
                pending = result;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                startActivityForResult(pick, 1);
                return true;
            }
        });
        web.loadUrl("file:///android_asset/connect.html");
    }

    @Override protected void onActivityResult(int code, int status, Intent data) {
        super.onActivityResult(code, status, data);
        if (code == 1 && pending != null) {
            pending.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(status, data));
            pending = null;
        }
    }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else if (server != null) recreate();
        else super.onBackPressed();
    }
}
