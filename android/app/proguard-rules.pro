# R8 is on so that the AAB carries a mapping file (Play warned that there was none).
# These parts are found by name at run time (plugins, the JavaScript bridge, the Spotify login), so they stay as they are;
# only the androidx libraries are shrunk.
-keep class com.raviv.hebrewLyrics.** { *; }
-keep class com.getcapacitor.** { *; }
-keep class org.apache.cordova.** { *; }
-keep class com.spotify.** { *; }
-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable
