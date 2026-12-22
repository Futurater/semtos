package app.semtos.drive;

import android.app.Activity;
import android.net.nsd.*;
import android.os.*;
import android.view.*;
import android.webkit.*;
import java.io.*;
import java.net.*;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private WebView web;
    private NsdManager nsd;
    private NsdManager.DiscoveryListener discovery;
    private final Handler main = new Handler(Looper.getMainLooper());
    private String origin, fallback;
    private volatile int generation;
    private boolean ready, visible, connecting;
    private HttpURLConnection activeFeed;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        nsd = getSystemService(NsdManager.class);
        try (BufferedReader in = new BufferedReader(new InputStreamReader(getAssets().open("origin")))) {
            origin = in.readLine();
            fallback = in.readLine();
            if ("".equals(origin)) origin=null;
        } catch(IOException error) { throw new IllegalStateException(error); }
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setBlockNetworkLoads(true);
        // WebView draws its HTML viewport through its own padding. Resize the
        // viewport with a native parent so the status bar and cutout stay clear.
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(0xff0c191a);
        root.addView(web, new ViewGroup.LayoutParams(-1,-1));
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets safe = insets.getInsetsIgnoringVisibility(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                // The keyboard covers the navigation bar. Reserve their union once.
                int keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
                view.setPadding(safe.left,safe.top,safe.right,Math.max(safe.bottom,keyboard));
                return WindowInsets.CONSUMED;
            }
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        web.addJavascriptInterface(new StartBridge(), "Trip");
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public void onPageFinished(WebView view, String url) { ready=true; start(); }
        });
        setContentView(root);
        root.requestApplyInsets();
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::onBackPressed);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web.loadUrl("file:///android_asset/index.html");
    }
    @Override public void onBackPressed() {
        if (!ready) { finish(); return; }
        web.evaluateJavascript(
            "(function(){var d=document.querySelectorAll('dialog[open]');" +
            "if(!d.length)return false;d[d.length-1].close('');return true;})()",
            handled -> {
                if (visible && !"true".equals(handled) && !moveTaskToBack(true)) finish();
            });
    }
    @Override public void onStart() { super.onStart(); visible=true; web.onResume(); start(); }
    @Override public void onStop() {
        visible=false;
        reset();
        web.evaluateJavascript("window.disconnect && disconnect()",null);
        web.onPause();
        super.onStop();
    }
    @Override public void onDestroy() {
        ready=false;
        web.removeJavascriptInterface("Trip");
        if (web.getParent() instanceof ViewGroup) ((ViewGroup)web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }

    private void stopDiscovery() {
        if(discovery!=null) {
            try { nsd.stopServiceDiscovery(discovery); }
            catch(IllegalArgumentException | SecurityException | IllegalStateException ignored) {}
            discovery=null;
        }
    }
    private void reset() {
        connectedEndpoint=null;
        generation++;
        main.removeCallbacksAndMessages(null);
        connecting=false;
        stopDiscovery();
        // Interrupt a blocked read without doing socket work on the UI thread.
        if (activeFeed!=null) {
            HttpURLConnection stale=activeFeed;
            activeFeed=null;
            new Thread(stale::disconnect,"semtos-close").start();
        }
    }
    private boolean direct;
    private void retry(int id) {
        if(id!=generation) return;
        if (origin==null && fallback!=null && !direct && visible) {
            if (connectedEndpoint!=null) web.evaluateJavascript("disconnect()",null);
            reset();
            direct=true;
            connect(generation, fallback);
            return;
        }
        direct=false;
        reset();
        web.evaluateJavascript("disconnect()",null);
        main.postDelayed(this::start,1500);
    }
    private void start() {
        if(!ready || !visible || discovery!=null || connecting) return;
        direct=false;
        int id=++generation;
        if(origin!=null) { connect(id,origin); return; }
        if(nsd==null) { retry(id); return; }
        discovery=new NsdManager.DiscoveryListener(){
            public void onDiscoveryStarted(String type){}
            public void onDiscoveryStopped(String type){}
            public void onStopDiscoveryFailed(String type,int code){}
            public void onServiceLost(NsdServiceInfo info){}
            public void onStartDiscoveryFailed(String type,int code){ main.post(()->retry(id)); }
            public void onServiceFound(NsdServiceInfo info) {
                main.post(()->{
                    if(id!=generation || connecting || !info.getServiceName().startsWith("SEMTOS")) return;
                    connecting=true;
                    NsdManager.ResolveListener resolver=new NsdManager.ResolveListener(){
                        public void onResolveFailed(NsdServiceInfo s,int code){ main.post(()->retry(id)); }
                        public void onServiceResolved(NsdServiceInfo s){
                            main.post(()->{
                                if(id!=generation) return;
                                InetAddress host=s.getHost();
                                if(host==null || !(host.isSiteLocalAddress() || host.isLinkLocalAddress())) {
                                    retry(id); return;
                                }
                                try { connect(id,new URL("http",host.getHostAddress(),s.getPort(),"").toString()); }
                                catch(MalformedURLException e){ retry(id); }
                            });
                        }
                    };
                    try { nsd.resolveService(info,resolver); }
                    catch(IllegalArgumentException | SecurityException | IllegalStateException failure) { retry(id); }
                });
            }
        };
        try { nsd.discoverServices("_semtos._tcp.",NsdManager.PROTOCOL_DNS_SD,discovery); }
        catch(IllegalArgumentException | SecurityException | IllegalStateException failure) { retry(id); return; }
        main.postDelayed(()->{ if(id==generation && connectedEndpoint==null) retry(id); },3000);
    }
    private volatile String connectedEndpoint;
    public final class StartBridge {
        // A dashboard dispatch may arrive without a recent WebView tap.
        @JavascriptInterface public void vibrateAlert(boolean on) {
            main.post(() -> {
                Vibrator motor = getSystemService(Vibrator.class);
                if (motor == null || !motor.hasVibrator()) return;
                if (on && visible) motor.vibrate(VibrationEffect.createWaveform(new long[]{0,150,100,150}, -1));
                else motor.cancel();
            });
        }

        @JavascriptInterface public boolean request(int scenario, String report) {
            final int id=generation;
            final String endpoint=connectedEndpoint;
            if(endpoint==null || scenario<1 || scenario>3 || report==null || !report.matches("[01][1-5][1-3]")) return false;
            new Thread(()->{
                if (id!=generation) return;
                HttpURLConnection request=null;
                boolean accepted=false;
                try {
                    request=(HttpURLConnection)new URL(endpoint+"/request-start").openConnection();
                    request.setInstanceFollowRedirects(false);
                    request.setConnectTimeout(3000);
                    request.setReadTimeout(3000);
                    request.setRequestMethod("POST");
                    request.setRequestProperty("X-Semtos-Report",report);
                    request.setRequestProperty("X-Semtos-Case",Integer.toString(scenario));
                    accepted=request.getResponseCode()==202;
                } catch(IOException ignored) {
                } finally {
                    if(request!=null) request.disconnect();
                    if(!accepted) main.post(()->{ if(id==generation) web.evaluateJavascript("requestFailed()",null); });
                }
            },"semtos-start").start();
            return true;
        }
    }
    private void connect(int id,String endpoint) {
        connecting=true;
        new Thread(()->{
            if (id!=generation) return;
            HttpURLConnection c=null;
            try {
                c=(HttpURLConnection)new URL(endpoint+"/events").openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(4000);
                c.setReadTimeout(5500);
                if(c.getResponseCode()!=200 || c.getContentType()==null ||
                    !c.getContentType().startsWith("text/event-stream")) return;
                final HttpURLConnection feed=c;
                main.post(()->{
                    if(id!=generation) return;
                    activeFeed=feed;
                    connectedEndpoint=endpoint;
                    stopDiscovery();
                    web.evaluateJavascript("waiting()",null);
                });
                try (BufferedReader in=new BufferedReader(new InputStreamReader(c.getInputStream(),"UTF-8"))) {
                    String line;
                    while(id==generation && (line=in.readLine())!=null) {
                        if(line.startsWith("data: ") && line.length()<24000) {
                            String json=JSONObject.quote(line.substring(6));
                            main.post(()->{ if(id==generation) web.evaluateJavascript("receive(JSON.parse("+json+"))",null); });
                        }
                    }
                }
            } catch(IOException ignored) {
                // Re-discover after Wi-Fi changes or a relay restart.
            } finally {
                if(c!=null) c.disconnect();
                main.post(()->{
                    if (id!=generation) return;
                    activeFeed=null;
                    retry(id);
                });
            }
        },"semtos-feed").start();
    }
}
