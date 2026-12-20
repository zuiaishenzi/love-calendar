package xyz.ourdays.mobile;

import android.content.Context;
import android.appwidget.AppWidgetManager;
import android.os.Bundle;
import android.text.*;
import android.graphics.Typeface;
import org.json.*;

final class WidgetMessages {
    String body="这条内容较长，轻触打开查看全文";
    int font=13;
    int topInset=16;
    boolean showCaption=false;
    private interface Measure { int height(String text,int size); }
    final JSONArray readItems=new JSONArray();
    static JSONArray queue(JSONObject state){JSONArray items=state.optJSONArray("items");if(items!=null)return items;JSONArray legacy=new JSONArray();JSONObject item=state.optJSONObject("item");if(item!=null)legacy.put(item);return legacy;}
    static String title(JSONObject state){JSONObject first=state.optJSONObject("item"),peer=state.optJSONObject("peer");return (peer==null?"对方":peer.optString("name","对方"))+" · "+(queue(state).length()>1?"未读消息":first!=null&&"chat".equals(first.optString("type"))?"聊天消息":"桌面留言");}
    private static int height(String text,int size,android.util.DisplayMetrics metrics,int width){TextPaint paint=new TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);paint.setTypeface(Typeface.DEFAULT);paint.setTextSize(android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP,size,metrics));StaticLayout.Builder builder=StaticLayout.Builder.obtain(text,0,text.length(),paint,Math.max(1,width)).setIncludePad(true).setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE);if(android.os.Build.VERSION.SDK_INT>=28)builder.setUseLineSpacingFromFallbacks(true);return builder.build().getHeight();}
    static boolean canRead(Context c,int id,String input){try{if(!WidgetProfiles.exists(c,id))return false;JSONObject state=WidgetStore.state(c),first=state.optJSONObject("item");if(first==null)return false;JSONArray shown=fit(c,id,state).readItems,requested=new JSONArray(input);if(requested.length()<1||requested.length()>shown.length())return false;for(int n=0;n<requested.length();n++){JSONObject a=requested.getJSONObject(n),b=shown.getJSONObject(n);if(a.optLong("id")!=b.optLong("id")||!a.optString("type").equals(b.optString("type")))return false;}return true;}catch(Exception error){return false;}}

    static WidgetMessages fit(Context c,int id,JSONObject state){
        Bundle options=AppWidgetManager.getInstance(c).getAppWidgetOptions(id);android.util.DisplayMetrics metrics=c.getResources().getDisplayMetrics();float dp=metrics.density;
        boolean landscape=c.getResources().getConfiguration().orientation==android.content.res.Configuration.ORIENTATION_LANDSCAPE;
        int width=Math.max(1,Math.round((options.getInt(landscape?AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH:AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,110)-24)*dp));
        int cardHeight=Math.round(options.getInt(landscape?AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT:AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT,options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT,110))*dp);
        android.view.View layout=android.view.LayoutInflater.from(c).inflate(R.layout.ourdays_widget,null);
        android.widget.TextView body=layout.findViewById(R.id.widget_body),title=layout.findViewById(R.id.widget_title),caption=layout.findViewById(R.id.widget_caption);
        body.setPadding(0,0,0,0);
        Measure measure=(text,size)->{body.setText(text);body.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP,size);return measured(body,width);};
        JSONArray queue=queue(state);StringBuilder all=new StringBuilder();for(int n=0;n<Math.min(8,queue.length());n++){JSONObject item=queue.optJSONObject(n);if(item==null)break;if(n>0)all.append('\n');all.append("• ").append(item.optString("text"));}
        int top=measure.height(all.toString(),13)>cardHeight*.45f?8:16;
        long started=WidgetStore.prefs(c).getLong("refresh-started",0);
        boolean status=WidgetStore.prefs(c).getBoolean("offline",false)||(started>0&&System.currentTimeMillis()-started<45000);
        title.setText(title(state));caption.setText("暂未同步 · 点击 ↻ 重试");
        int available=cardHeight-Math.round((top+10+32+4+4)*dp)-measured(title,width)-(status?measured(caption,width)+Math.round(4*dp):0);
        WidgetMessages result=fit(queue,width,available,measure);result.topInset=top;result.showCaption=status;return result;
    }
    private static int measured(android.widget.TextView view,int width){view.measure(android.view.View.MeasureSpec.makeMeasureSpec(width,android.view.View.MeasureSpec.EXACTLY),android.view.View.MeasureSpec.makeMeasureSpec(0,android.view.View.MeasureSpec.UNSPECIFIED));return view.getMeasuredHeight();}
    static WidgetMessages fit(JSONArray queue,int width,int available,float sp){android.util.DisplayMetrics metrics=new android.util.DisplayMetrics();metrics.density=1;metrics.scaledDensity=sp;return fit(queue,width,available,metrics);}
    private static WidgetMessages fit(JSONArray queue,int width,int available,android.util.DisplayMetrics metrics){
        return fit(queue,width,available,(text,size)->height(text,size,metrics,width));
    }
    private static WidgetMessages fit(JSONArray queue,int width,int available,Measure measure){
        WidgetMessages result=new WidgetMessages();JSONObject first=queue.optJSONObject(0);if(first==null)return result;
        String firstText="• "+first.optString("text");int minimum=measure.height(firstText,13)<=available?13:11;
        if(measure.height(firstText,minimum)>available)return result;
        result.font=minimum;
        String body="";
        for(int n=0;n<Math.min(8,queue.length());n++){JSONObject item=queue.optJSONObject(n);if(item==null||!item.optString("type").matches("note|chat")||item.optLong("id")<=0)break;
            String next=body.isEmpty()?"• "+item.optString("text"):body+"\n• "+item.optString("text");if(measure.height(next,result.font)>available)break;
            try{result.readItems.put(new JSONObject().put("type",item.optString("type")).put("id",item.optLong("id")));}catch(JSONException impossible){break;}body=next;
        }
        if(result.readItems.length()>0){result.body=body;for(int size:new int[]{18,17,16,15,14,13,12,11}){if(size>=minimum&&measure.height(body,size)<=available){result.font=size;break;}}}return result;
    }
}
