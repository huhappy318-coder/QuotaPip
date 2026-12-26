#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#import <Carbon/Carbon.h>

// A non-activating native companion. The WebView remains the only owner of quota state.
typedef void (*PipAction)(int);
static PipAction actionHandler;
static EventHotKeyRef hotKeyToggle = NULL;
static EventHotKeyRef hotKeyPrivacy = NULL;
static EventHandlerRef hotKeyHandler = NULL;
static const CGFloat baseSide = 76;
static const CGFloat baseHeight = 82;
static NSString * const positionKey=@"QuotaPip.orb.origin.v1";

static CGFloat clamp(CGFloat n,CGFloat a,CGFloat b){return MAX(a,MIN(b,n));}
static NSScreen *displayFor(NSPoint point){
    for (NSScreen *screen in NSScreen.screens) if (NSPointInRect(point,screen.frame)) return screen;
    return NSScreen.mainScreen ?: NSScreen.screens.firstObject;
}
static NSPoint bounded(NSPoint p,NSRect area,NSSize size) {
    CGFloat minX=NSMinX(area)+3;
    CGFloat maxX=MAX(minX,NSMaxX(area)-size.width-3);
    CGFloat minY=NSMinY(area)+3;
    CGFloat maxY=MAX(minY,NSMaxY(area)-size.height-3);
    return NSMakePoint(round(clamp(p.x,minX,maxX)),
                       round(clamp(p.y,minY,maxY)));
}
static NSPoint snapped(NSPoint p,NSRect area,NSSize size,BOOL enabled) {
    NSPoint b=bounded(p,area,size);
    if(!enabled)return b;
    const CGFloat threshold=12.0;
    const CGFloat inset=6.0;
    CGFloat minX=NSMinX(area)+inset, maxX=NSMaxX(area)-size.width-inset;
    CGFloat minY=NSMinY(area)+inset, maxY=NSMaxY(area)-size.height-inset;
    if(fabs(b.x-minX)<=threshold)b.x=minX;
    else if(fabs(b.x-maxX)<=threshold)b.x=maxX;
    if(fabs(b.y-minY)<=threshold)b.y=minY;
    else if(fabs(b.y-maxY)<=threshold)b.y=maxY;
    return NSMakePoint(round(b.x),round(b.y));
}
static NSWindowCollectionBehavior behaviorFor(BOOL fullscreenHide) {
    if(fullscreenHide){
        return NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorIgnoresCycle;
    }
    return NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorFullScreenAuxiliary|NSWindowCollectionBehaviorIgnoresCycle;
}
static NSPanel *floatingPanel(NSSize size) {
    NSPanel *w=[[NSPanel alloc] initWithContentRect:NSMakeRect(0,0,size.width,size.height)
        styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel
        backing:NSBackingStoreBuffered defer:NO];
    w.hidesOnDeactivate=NO;
    w.releasedWhenClosed=NO;
    w.opaque=NO;
    w.hasShadow=NO;
    w.backgroundColor=NSColor.clearColor;
    w.level=NSFloatingWindowLevel;
    w.animationBehavior=NSWindowAnimationBehaviorNone;
    w.collectionBehavior=behaviorFor(YES);
    w.excludedFromWindowsMenu=YES;
    w.movable=NO;
    return w;
}
static NSColor *rgb(int hex,CGFloat alpha) {
    return [NSColor colorWithSRGBRed:((hex>>16)&255)/255.0 green:((hex>>8)&255)/255.0 blue:(hex&255)/255.0 alpha:alpha];
}
static void drawPipMood(CGFloat extent, BOOL empty) {
    [NSGraphicsContext saveGraphicsState];
    NSAffineTransform *xf = [NSAffineTransform transform];
    [xf translateXBy:-extent / 2.0 yBy:extent / 2.0];
    [xf scaleXBy:extent / 256.0 yBy:-extent / 256.0];
    [xf concat];

    NSBezierPath *mark = [NSBezierPath bezierPath];
    mark.lineWidth = 6.0;
    mark.lineCapStyle = NSLineCapStyleRound;
    if (empty) {
        [rgb(0xffe2b4, 1) setFill];
        [[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(80.0, 116.0, 16.0, 20.0)] fill];
        [[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(161.0, 106.0, 16.0, 20.0)] fill];
        [mark moveToPoint:NSMakePoint(80.0, 125.0)];
        [mark curveToPoint:NSMakePoint(96.0, 125.0)
             controlPoint1:NSMakePoint(84.0, 134.0)
             controlPoint2:NSMakePoint(92.0, 134.0)];
        [mark moveToPoint:NSMakePoint(161.0, 115.0)];
        [mark curveToPoint:NSMakePoint(177.0, 115.0)
             controlPoint1:NSMakePoint(165.0, 124.0)
             controlPoint2:NSMakePoint(173.0, 124.0)];
    } else {
        [mark moveToPoint:NSMakePoint(72.0, 111.0)];
        [mark lineToPoint:NSMakePoint(103.0, 104.0)];
        [mark moveToPoint:NSMakePoint(154.0, 94.0)];
        [mark lineToPoint:NSMakePoint(185.0, 101.0)];
    }
    [rgb(0x432a22, 1) setStroke];
    [mark stroke];
    [NSGraphicsContext restoreGraphicsState];
}
static void paintText(NSString *text,NSRect r,CGFloat font,NSColor *color,NSTextAlignment align) {
    NSMutableParagraphStyle *style=[NSMutableParagraphStyle new];
    style.alignment=align;
    style.lineBreakMode=NSLineBreakByTruncatingTail;
    [text drawInRect:r withAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:font weight:NSFontWeightSemibold],
        NSForegroundColorAttributeName:color,NSParagraphStyleAttributeName:style}];
}

@interface PipBubble : NSView
@property(nonatomic,copy) NSString *heading;
@property(nonatomic,copy) NSString *meter;
@property(nonatomic,copy) NSString *hint;
@end
@implementation PipBubble
-(void)drawRect:(NSRect)rect {
    NSRect card=NSInsetRect(self.bounds,0.5,0.5);
    NSBezierPath *bg=[NSBezierPath bezierPathWithRoundedRect:card xRadius:15 yRadius:15];
    [rgb(0x0f2823,0.97) setFill];
    [bg fill];
    [rgb(0x9be4c8,0.26) setStroke];
    bg.lineWidth=1.0;
    [bg stroke];
    paintText(self.heading,NSMakeRect(14,self.bounds.size.height-29,self.bounds.size.width-28,20),13,rgb(0xf4fbf7,1),NSTextAlignmentLeft);
    if(self.meter.length)paintText(self.meter,NSMakeRect(14,30,self.bounds.size.width-28,20),13,rgb(0xffd782,1),NSTextAlignmentLeft);
    paintText(self.hint,NSMakeRect(14,9,self.bounds.size.width-28,17),11,rgb(0xa4d7c1,0.95),NSTextAlignmentLeft);
}
@end

@interface PipOrb : NSView
@property(nonatomic,strong) NSImage *face;
@property(nonatomic,strong) NSPanel *hintPanel;
@property(nonatomic,strong) NSTrackingArea *tracking;
@property(nonatomic,strong) NSTimer *hoverTimer;
@property(nonatomic,strong) NSTimer *idleTimer;
@property(nonatomic,strong) NSTimer *flashTimer;
@property(nonatomic,copy) NSString *badge;
@property(nonatomic,copy) NSString *heading;
@property(nonatomic,copy) NSString *meter;
@property(nonatomic,strong) CALayer *burst;
@property(nonatomic) double fraction;
@property(nonatomic) BOOL low;
@property(nonatomic) double scale;
@property(nonatomic) BOOL chinese;
@property(nonatomic) BOOL hovering;
@property(nonatomic) BOOL moving;
@property(nonatomic) BOOL busy;
@property(nonatomic) BOOL mascot;
@property(nonatomic) BOOL snapEnabled;
@property(nonatomic) BOOL dimEnabled;
@property(nonatomic) BOOL fullscreenHide;
@property(nonatomic) BOOL scrollEnabled;
@property(nonatomic) BOOL privacyMode;
@property(nonatomic) BOOL screensAsleep;
@property(nonatomic) NSPoint start;
@property(nonatomic) NSPoint origin;
@property(nonatomic) NSTimeInterval lastScroll;
-(void)sendBubbles:(BOOL)heart;
-(void)cancelTimers;
-(void)wakeAlpha;
-(void)scheduleIdleDim;
-(void)applyScale:(double)nextScale;
-(void)flashHint;
@end

static NSPanel *orbPanel;
static PipOrb *orb;
@implementation PipOrb
-(BOOL)acceptsFirstMouse:(NSEvent *)event {return YES;}
-(BOOL)isAccessibilityElement{return YES;}
-(NSString *)accessibilityRole{return NSAccessibilityButtonRole;}
-(NSString *)accessibilityLabel{
    if(self.privacyMode)return @"QuotaPip";
    return self.meter.length?[NSString stringWithFormat:@"%@ · %@",self.heading ?: @"QuotaPip",self.meter]:self.heading ?: @"QuotaPip";
}
-(BOOL)accessibilityPerformPress{if(actionHandler)actionHandler(1);return YES;}
-(void)resetCursorRects{[self addCursorRect:self.bounds cursor:NSCursor.pointingHandCursor];}
-(void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (self.tracking) [self removeTrackingArea:self.tracking];
    self.tracking=[[NSTrackingArea alloc] initWithRect:NSZeroRect options:NSTrackingInVisibleRect|NSTrackingActiveAlways|NSTrackingMouseEnteredAndExited owner:self userInfo:nil];
    [self addTrackingArea:self.tracking];
}
-(void)cancelTimers {
    [self.hoverTimer invalidate];
    self.hoverTimer=nil;
    [self.idleTimer invalidate];
    self.idleTimer=nil;
    [self.flashTimer invalidate];
    self.flashTimer=nil;
}
-(void)wakeAlpha {
    if(orbPanel && orbPanel.alphaValue < 0.999){
        orbPanel.alphaValue=1.0;
    }
    [self.idleTimer invalidate];
    self.idleTimer=nil;
}
-(void)scheduleIdleDim {
    [self.idleTimer invalidate];
    self.idleTimer=nil;
    if(!self.dimEnabled || self.hovering || self.moving || self.screensAsleep || !self.window.visible){
        orbPanel.alphaValue=1.0;
        return;
    }
    __weak PipOrb *weakSelf=self;
    self.idleTimer=[NSTimer scheduledTimerWithTimeInterval:8.0 repeats:NO block:^(NSTimer * _Nonnull t){
        (void)t;
        PipOrb *s=weakSelf;
        if(!s || !s.dimEnabled || s.hovering || s.moving || s.screensAsleep || !s.window.visible)return;
        orbPanel.alphaValue=0.70;
    }];
}
-(void)applyScale:(double)nextScale {
    double clamped=clamp(nextScale,0.85,1.2);
    if(fabs(self.scale-clamped)<0.001)return;
    self.scale=clamped;
    NSSize newSize=NSMakeSize(round(baseSide*clamped),round(baseHeight*clamped));
    NSRect f=self.window.frame;
    NSPoint center=NSMakePoint(NSMidX(f),NSMidY(f));
    NSRect area=displayFor(center).visibleFrame;
    NSPoint origin=bounded(NSMakePoint(center.x-newSize.width/2,center.y-newSize.height/2),area,newSize);
    [self.window setFrame:NSMakeRect(origin.x,origin.y,newSize.width,newSize.height) display:YES];
    self.needsDisplay=YES;
}
-(void)drawRect:(NSRect)dirty {
    CGFloat sc=self.scale>0?self.scale:1.0;
    [NSGraphicsContext saveGraphicsState];
    NSAffineTransform *tx=[NSAffineTransform transform];
    [tx scaleBy:sc];
    [tx concat];

    NSPoint center=NSMakePoint(38,46);
    CGFloat r=self.hovering?31:29;
    CGFloat available=self.privacyMode?-1:self.fraction;
    NSColor *tone=available<0?rgb(0x839b95,1):(self.low?rgb(0xffb75b,1):rgb(0x66e2b5,1));
    NSRect disk=NSMakeRect(center.x-r,center.y-r,2*r,2*r);
    [NSGraphicsContext saveGraphicsState];
    NSShadow *shadow=[NSShadow new];
    shadow.shadowBlurRadius=7; shadow.shadowColor=rgb(0x051a16,.34); shadow.shadowOffset=NSMakeSize(0,-2.5); [shadow set];
    [rgb(0x0f2723,0.98)setFill];
    [[NSBezierPath bezierPathWithOvalInRect:NSInsetRect(disk,-1,-1)] fill];
    [NSGraphicsContext restoreGraphicsState];
    [rgb(0xa8ebd2,0.18)setStroke];
    NSBezierPath *rim=[NSBezierPath bezierPathWithOvalInRect:NSInsetRect(disk,-0.5,-0.5)];
    rim.lineWidth=1.0; [rim stroke];
    [rgb(0x2d4b43,1)setStroke];
    NSBezierPath *outer=[NSBezierPath bezierPathWithOvalInRect:NSInsetRect(disk,1.8,1.8)];
    outer.lineWidth=3.2; [outer stroke];
    if(!self.privacyMode && (available>0||self.busy)){
        NSBezierPath *arc=[NSBezierPath bezierPath];
        CGFloat span=self.busy?90:clamp(available,0,1)*360;
        [arc appendBezierPathWithArcWithCenter:center radius:r-1.8 startAngle:90 endAngle:90-span clockwise:YES];
        arc.lineWidth=3.4; arc.lineCapStyle=NSLineCapStyleRound;
        [(self.busy?rgb(0xffd782,1):tone)setStroke];[arc stroke];
    }
    [NSGraphicsContext saveGraphicsState];
    [[NSBezierPath bezierPathWithOvalInRect:NSInsetRect(disk,4.8,4.8)]addClip];
    if (self.mascot) {
        CGFloat extent=(r-4)*2.40;
        NSAffineTransform *tilt=[NSAffineTransform transform];
        [tilt translateXBy:center.x yBy:center.y];
        if(self.hovering && !self.privacyMode)[tilt rotateByDegrees:-9];
        [tilt concat];
        [self.face drawInRect:NSMakeRect(-extent/2,-extent/2,extent,extent) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1];
        if (available >= 0 && self.low) drawPipMood(extent, available == 0);
    }else{
        paintText(@"P",NSMakeRect(15,32,46,30),24,NSColor.whiteColor,NSTextAlignmentCenter);
    }
    [NSGraphicsContext restoreGraphicsState];
    NSString *label=self.privacyMode?@"•••":(self.badge.length?self.badge:@"Pip");
    CGFloat font=label.length>7?10.5:12;
    CGFloat width=clamp([label sizeWithAttributes:@{NSFontAttributeName:[NSFont boldSystemFontOfSize:font]}].width+16,40,74);
    NSRect bar=NSMakeRect(38-width/2,3,width,21);
    NSBezierPath *pill=[NSBezierPath bezierPathWithRoundedRect:bar xRadius:10.5 yRadius:10.5];
    [rgb(0x0d2621,0.98)setFill];[pill fill];[rgb(0x9be4c8,0.58)setStroke];pill.lineWidth=1;[pill stroke];
    paintText(label,NSMakeRect(bar.origin.x+2,5.5,bar.size.width-4,16),font,rgb(0xf4fbf7,1),NSTextAlignmentCenter);

    [NSGraphicsContext restoreGraphicsState];
}
-(void)wiggle{
    if(self.privacyMode || self.screensAsleep || NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion)return;
    CAKeyframeAnimation *a=[CAKeyframeAnimation animationWithKeyPath:@"transform.translation.y"];
    a.values=@[@0,@3,@(-1),@0];a.duration=.28;
    [self.layer addAnimation:a forKey:@"pip.bob"];
}
-(void)sendBubbles:(BOOL)heart{
    if(self.privacyMode || self.screensAsleep || !self.mascot || !self.window.visible || NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion)return;
    [self.burst removeFromSuperlayer];
    CALayer *burst=[CALayer layer];
    self.burst=burst;
    burst.frame=self.bounds;
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    __weak CALayer *weakBurst=burst;
    __weak PipOrb *weakSelf=self;
    [CATransaction setCompletionBlock:^{
        [weakBurst removeFromSuperlayer];
        PipOrb *s=weakSelf;
        if(s && s.burst==weakBurst) s.burst=nil;
    }];
    [self.layer addSublayer:burst];
    CGFloat sc=self.scale>0?self.scale:1.0;
    for(NSInteger i=0;i<3;i++){
        CAShapeLayer *dot=[CAShapeLayer layer];
        dot.frame=self.bounds;
        dot.opacity=0;
        dot.lineWidth=1;
        dot.strokeColor=rgb(0xfffcf0,.97).CGColor;
        CGFloat x=(i==0?8:i==1?10:67)*sc, y=(i==1?34:46)*sc;
        CGFloat r=(i==1?2.8:4.2)*sc;
        CGMutablePathRef path=CGPathCreateMutable();
        if(heart&&i==2){
            CGPathMoveToPoint(path,NULL,x,y-5*sc);
            CGPathAddCurveToPoint(path,NULL,x-10*sc,y+1*sc,x-5*sc,y+8*sc,x,y+3*sc);
            CGPathAddCurveToPoint(path,NULL,x+5*sc,y+8*sc,x+10*sc,y+1*sc,x,y-5*sc);
            CGPathCloseSubpath(path);
            dot.fillColor=rgb(0xff746b,1).CGColor;
        }else{
            CGPathAddEllipseInRect(path,NULL,CGRectMake(x-r,y-r,2*r,2*r));
            CGPathMoveToPoint(path,NULL,x-r*.55,y);
            CGPathAddQuadCurveToPoint(path,NULL,x-r*.6,y+r*.6,x,y+r*.6);
            dot.fillColor=rgb(0x67d9cf,.78).CGColor;
        }
        dot.path=path;
        CGPathRelease(path);
        [burst addSublayer:dot];
        CAKeyframeAnimation *opacity=[CAKeyframeAnimation animationWithKeyPath:@"opacity"];
        opacity.values=@[@0,@1,@1,@0];
        opacity.keyTimes=@[@0,@.15,@.74,@1];
        CABasicAnimation *rise=[CABasicAnimation animationWithKeyPath:@"transform.translation.y"];
        rise.fromValue=@0;rise.toValue=@((dot.geometryFlipped||self.layer.geometryFlipped?-23:23)*sc);
        CAAnimationGroup *a=[CAAnimationGroup animation];
        a.animations=@[opacity,rise];a.duration=.76+i*.07;
        a.beginTime=[dot convertTime:CACurrentMediaTime() fromLayer:nil]+i*.06;
        a.timingFunction=[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
        [dot addAnimation:a forKey:@"pip.bubbles"];
    }
    [CATransaction commit];
}
-(void)showHint{
    if((!self.hovering && !self.flashTimer)||self.moving||!self.window.visible||self.screensAsleep)return;
    if(!self.hintPanel){
        self.hintPanel=floatingPanel(NSMakeSize(284,58));
        self.hintPanel.ignoresMouseEvents=YES;
        self.hintPanel.contentView=[[PipBubble alloc] initWithFrame:NSMakeRect(0,0,284,58)];
        self.hintPanel.hasShadow=YES;
    }
    PipBubble *b=(PipBubble *)self.hintPanel.contentView;
    BOOL showMeter=!self.privacyMode && self.meter.length>0;
    NSSize size=NSMakeSize(284,showMeter?80:58);
    if(!NSEqualSizes(self.hintPanel.frame.size,size))[self.hintPanel setContentSize:size];
    b.heading=self.privacyMode?@"QuotaPip":(self.heading ?: @"QuotaPip");
    b.meter=showMeter?self.meter:@"";
    b.hint=self.privacyMode?(self.chinese?@"已隐藏读数 · 点击展开":@"Readings hidden · Click to open"):
        (self.chinese?@"点击查看全部   ·   滚动切换   ·   右键更多":@"Click to open  ·  Scroll to switch  ·  Right-click");
    b.needsDisplay=YES;
    NSRect f=self.window.frame;
    NSPoint center=NSMakePoint(NSMidX(f),NSMidY(f));
    NSScreen *scr=self.window.screen ?: displayFor(center) ?: NSScreen.screens.firstObject;
    if(!scr)return;
    NSRect area=scr.visibleFrame;
    CGFloat x=NSMinX(f)-NSWidth(self.hintPanel.frame)-4;
    if(x<NSMinX(area)) x=NSMaxX(f)+4;
    [self.hintPanel setFrameOrigin:bounded(NSMakePoint(x,NSMidY(f)-size.height/2),area,size)];
    [self.hintPanel orderFrontRegardless];
}
-(void)mouseEntered:(NSEvent *)e{
    (void)e;
    self.hovering=YES;
    [self wakeAlpha];
    self.needsDisplay=YES;
    [self.hoverTimer invalidate];
    __weak PipOrb *weakSelf=self;
    // 280ms delay prevents flashing on quick cursor pass-bys.
    self.hoverTimer=[NSTimer scheduledTimerWithTimeInterval:0.28 repeats:NO block:^(NSTimer * _Nonnull t){
        (void)t;
        PipOrb *s=weakSelf;
        if(!s||!s.hovering||s.moving||!s.window.visible||s.screensAsleep)return;
        [s wiggle];
        [s sendBubbles:NO];
        [s showHint];
    }];
}
-(void)flashHint{
    if(self.privacyMode||self.screensAsleep||self.moving||!self.window.visible)return;
    [self.flashTimer invalidate];
    __weak PipOrb *weakSelf=self;
    self.flashTimer=[NSTimer scheduledTimerWithTimeInterval:1.6 repeats:NO block:^(NSTimer * _Nonnull t){
        (void)t;
        PipOrb *s=weakSelf;
        if(!s)return;
        s.flashTimer=nil;
        if(!s.hovering)[s.hintPanel orderOut:nil];
    }];
    [self showHint];
}
-(void)mouseExited:(NSEvent *)e{
    (void)e;
    self.hovering=NO;
    [self.hoverTimer invalidate];
    self.hoverTimer=nil;
    [self.flashTimer invalidate];
    self.flashTimer=nil;
    self.needsDisplay=YES;
    [self.hintPanel orderOut:nil];
    [self scheduleIdleDim];
}
-(void)mouseDown:(NSEvent *)e{
    (void)e;
    [self wakeAlpha];
    [self.hoverTimer invalidate];
    self.hoverTimer=nil;
    [self.flashTimer invalidate];
    self.flashTimer=nil;
    self.start=NSEvent.mouseLocation;
    self.origin=self.window.frame.origin;
    self.moving=NO;
    [self.hintPanel orderOut:nil];
}
-(void)mouseDragged:(NSEvent *)e{
    (void)e;
    NSPoint p=NSEvent.mouseLocation;
    CGFloat dx=p.x-self.start.x, dy=p.y-self.start.y;
    if(!self.moving&&hypot(dx,dy)<4)return;
    self.moving=YES;
    [self.window setFrameOrigin:bounded(NSMakePoint(self.origin.x+dx,self.origin.y+dy),displayFor(p).visibleFrame,self.window.frame.size)];
}
-(void)mouseUp:(NSEvent *)e{
    if(self.moving){
        self.moving=NO;
        NSPoint p=NSEvent.mouseLocation;
        NSPoint finalPos=snapped(self.window.frame.origin,displayFor(p).visibleFrame,self.window.frame.size,self.snapEnabled);
        [self.window setFrameOrigin:finalPos];
        [NSUserDefaults.standardUserDefaults setObject:NSStringFromPoint(finalPos) forKey:positionKey];
        [self wiggle];
    }else{
        [self wiggle];
        [self sendBubbles:YES];
        if(self.mascot&&(e.modifierFlags&NSEventModifierFlagOption)){[self showHint];[self scheduleIdleDim];return;}
        if(actionHandler)actionHandler(1);
    }
    [self scheduleIdleDim];
}
-(void)scrollWheel:(NSEvent *)e{
    if(!self.scrollEnabled)return;
    if(e.momentumPhase!=NSEventPhaseNone||fabs(e.scrollingDeltaY)<0.7||e.timestamp-self.lastScroll<.55)return;
    self.lastScroll=e.timestamp;
    [self wakeAlpha];
    [self wiggle];
    if(actionHandler)actionHandler(e.scrollingDeltaY>0?2:3);
    [self.hoverTimer invalidate];
    self.hoverTimer=nil;
    [self flashHint];
    [self scheduleIdleDim];
}
-(void)sendAction:(NSMenuItem *)item{
    [self wakeAlpha];
    if(item.tag==7){[NSUserDefaults.standardUserDefaults removeObjectForKey:positionKey];[self resetPosition];return;}
    if(item.tag==8){[self wiggle];[self sendBubbles:YES];[self scheduleIdleDim];return;}
    if(item.tag!=12)[self wiggle];
    if(actionHandler)actionHandler((int)item.tag);
    [self scheduleIdleDim];
}
-(void)resetPosition{
    NSString *old=[NSUserDefaults.standardUserDefaults stringForKey:positionKey];
    NSPoint p=old?NSPointFromString(old):NSZeroPoint;
    NSSize sz=self.window.frame.size;
    NSScreen *scr=old
        ? (displayFor(NSMakePoint(p.x+sz.width/2,p.y+sz.height/2)) ?: self.window.screen ?: NSScreen.screens.firstObject)
        : (self.window.screen ?: NSScreen.mainScreen ?: NSScreen.screens.firstObject);
    if(!scr)return;
    NSRect f=scr.visibleFrame;
    if(!old)p=NSMakePoint(NSMaxX(f)-sz.width-14,NSMinY(f)+NSHeight(f)*.59);
    [self.window setFrameOrigin:bounded(p,f,sz)];
}
-(void)rightMouseDown:(NSEvent *)e{
    [self wakeAlpha];
    [self.hoverTimer invalidate];
    self.hoverTimer=nil;
    [self.hintPanel orderOut:nil];
    NSMenu *menu=[NSMenu new];
    NSArray *options=self.chinese?@[@"查看全部额度",@"上一个账户",@"下一个账户",@"立即刷新",@"隐藏悬浮球",@"打开设置",@"恢复默认位置"]:@[@"All quotas",@"Previous account",@"Next account",@"Refresh now",@"Hide floating Pip",@"Open settings",@"Reset position"];
    for(NSUInteger i=0;i<options.count;i++){
        if(i==1||i==4)[menu addItem:NSMenuItem.separatorItem];
        NSMenuItem *item=[menu addItemWithTitle:options[i] action:@selector(sendAction:) keyEquivalent:@""];
        item.target=self;item.tag=i+1;
        if(i==0&&!self.privacyMode&&self.meter.length){
            NSMenuItem *usage=[menu addItemWithTitle:self.chinese?@"Token 用量":@"Token usage" action:@selector(sendAction:) keyEquivalent:@""];
            usage.target=self;usage.tag=9;
        }
        if(i==3&&self.mascot&&!self.privacyMode){
            NSMenuItem *pet=[menu addItemWithTitle:self.chinese?@"摸摸皮皮":@"Pet Pip" action:@selector(sendAction:) keyEquivalent:@""];
            pet.target=self;pet.tag=8;
        }
        if(i==3){
            NSMenuItem *priv=[menu addItemWithTitle:self.chinese?@"隐私遮挡":@"Privacy mode" action:@selector(sendAction:) keyEquivalent:@""];
            priv.target=self;priv.tag=12;
            priv.state=self.privacyMode?NSControlStateValueOn:NSControlStateValueOff;
        }
    }
    [NSMenu popUpContextMenu:menu withEvent:e forView:self];
    [self scheduleIdleDim];
}
@end

void qp_make_orb(const unsigned char *png, size_t count,PipAction handler){
    actionHandler=handler;
    orbPanel=floatingPanel(NSMakeSize(baseSide,baseHeight));
    orbPanel.title=@"Pip";
    orb=[[PipOrb alloc] initWithFrame:NSMakeRect(0,0,baseSide,baseHeight)];
    orb.wantsLayer=YES;
    orb.scale=1.0;
    orb.snapEnabled=YES;
    orb.dimEnabled=NO;
    orb.fullscreenHide=YES;
    orb.scrollEnabled=YES;
    orb.face=[[NSImage alloc] initWithData:[NSData dataWithBytes:png length:count]];
    orbPanel.contentView=orb;
    [orb resetPosition];
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidChangeScreenParametersNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *n){(void)n; [orb resetPosition];}];
    NSNotificationCenter *ws=NSWorkspace.sharedWorkspace.notificationCenter;
    void (^sleepBlock)(NSNotification *)=^(NSNotification *n){
        (void)n;
        orb.screensAsleep=YES;
        [orb cancelTimers];
        [orb.hintPanel orderOut:nil];
        [orb.burst removeFromSuperlayer];
        orb.burst=nil;
    };
    void (^wakeBlock)(NSNotification *)=^(NSNotification *n){
        (void)n;
        orb.screensAsleep=NO;
        [orb scheduleIdleDim];
        static NSTimeInterval lastWake = 0;
        NSTimeInterval now = CACurrentMediaTime();
        if (lastWake == 0 || now - lastWake >= 2.0) {
            lastWake = now;
            if (actionHandler) actionHandler(10);
        }
    };
    [ws addObserverForName:NSWorkspaceScreensDidSleepNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:sleepBlock];
    [ws addObserverForName:NSWorkspaceWillSleepNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:sleepBlock];
    [ws addObserverForName:NSWorkspaceScreensDidWakeNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:wakeBlock];
    [ws addObserverForName:NSWorkspaceDidWakeNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:wakeBlock];
}
void qp_pet_orb(void){
    if(orbPanel.visible&&orb.mascot&&!orb.privacyMode){[orb wakeAlpha];[orb wiggle];[orb sendBubbles:YES];[orb scheduleIdleDim];}
}
void qp_reset_orb(void){
    if(!orbPanel||!orb)return;
    [NSUserDefaults.standardUserDefaults removeObjectForKey:positionKey];
    [orb resetPosition];
    [orb wakeAlpha];
    [orb scheduleIdleDim];
}
void qp_update_orb(int show,const char *badge,const char *heading,const char *meter,double fraction,int low,int zh,int busy,int mascot,double scale,int snap,int dim,int fullscreenHide,int scroll,int privacy){
    if (!orbPanel || !orb) return;
    BOOL refreshed=orb.busy&&!busy;
    orb.badge=[NSString stringWithUTF8String:badge ?: ""];
    orb.heading=[NSString stringWithUTF8String:heading ?: "QuotaPip"];
    orb.meter=[NSString stringWithUTF8String:meter ?: ""];
    orb.privacyMode=privacy!=0;
    if(!mascot||!show||orb.privacyMode){[orb.burst removeFromSuperlayer];orb.burst=nil;}
    orb.low=low!=0 && !orb.privacyMode;
    orb.fraction=fraction;orb.chinese=zh!=0;orb.busy=busy!=0;orb.mascot=mascot!=0;
    orb.snapEnabled=snap!=0;
    orb.dimEnabled=dim!=0;
    orb.scrollEnabled=scroll!=0;
    if(orb.fullscreenHide!=(fullscreenHide!=0)){
        orb.fullscreenHide=fullscreenHide!=0;
        orbPanel.collectionBehavior=behaviorFor(orb.fullscreenHide);
    }
    [orb applyScale:scale];
    orb.needsDisplay=YES;
    if (show) {
        if(!orbPanel.visible){[orb resetPosition];[orbPanel orderFrontRegardless];}
        if(refreshed && !orb.privacyMode)[orb wiggle];
        if(orb.privacyMode){
            [orb.flashTimer invalidate];
            orb.flashTimer=nil;
            if(orb.hovering)[orb showHint];
            else [orb.hintPanel orderOut:nil];
        }else if((orb.hovering && !orb.hoverTimer) || orb.flashTimer != nil){
            [orb showHint];
        }
        [orb scheduleIdleDim];
    }else{
        orb.hovering=NO;
        [orb cancelTimers];
        [orb.hintPanel orderOut:nil];
        [orbPanel orderOut:nil];
    }
}
void qp_anchor_orb(void *window){
    if(!orbPanel||!orbPanel.visible||!window)return;
    NSWindow *main=(__bridge NSWindow *)window;
    NSRect f=orbPanel.frame;
    NSPoint center=NSMakePoint(NSMidX(f),NSMidY(f));
    NSScreen *scr=orbPanel.screen ?: displayFor(center) ?: NSScreen.screens.firstObject;
    if(!scr)return;
    NSRect screen=scr.visibleFrame;
    CGFloat x=NSMinX(f)-NSWidth(main.frame)-8;
    if(x<NSMinX(screen))x=NSMaxX(f)+8;
    NSPoint origin=NSMakePoint(x,NSMidY(f)-NSHeight(main.frame)/2);
    [main setFrameOrigin:bounded(origin,screen,main.frame.size)];
}

static OSStatus qp_hotkey_cb(EventHandlerCallRef next, EventRef event, void *data) {
    (void)data;
    EventHotKeyID hkID = {0, 0};
    OSStatus err = GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL, sizeof(hkID), NULL, &hkID);
    if (err != noErr || hkID.signature != 'QPIP') {
        return CallNextEventHandler(next, event);
    }
    if (hkID.id == 1 || hkID.id == 2) {
        if (actionHandler != NULL && !(orb && orb.screensAsleep)) {
            actionHandler(hkID.id == 1 ? 11 : 12);
        }
        return noErr;
    }
    return CallNextEventHandler(next, event);
}

void qp_set_hotkeys(int enabled) {
    if (enabled) {
        if (!hotKeyHandler) {
            EventTypeSpec spec = {kEventClassKeyboard, kEventHotKeyPressed};
            if (InstallApplicationEventHandler(&qp_hotkey_cb, 1, &spec, NULL, &hotKeyHandler) != noErr) {
                hotKeyHandler = NULL;
            }
        }
        if (hotKeyHandler && !hotKeyToggle) {
            EventHotKeyID id1 = {'QPIP', 1};
            if (RegisterEventHotKey(kVK_ANSI_Q, cmdKey | optionKey, id1, GetApplicationEventTarget(), 0, &hotKeyToggle) != noErr) {
                hotKeyToggle = NULL;
            }
        }
        if (hotKeyHandler && !hotKeyPrivacy) {
            EventHotKeyID id2 = {'QPIP', 2};
            if (RegisterEventHotKey(kVK_ANSI_P, cmdKey | optionKey | shiftKey, id2, GetApplicationEventTarget(), 0, &hotKeyPrivacy) != noErr) {
                hotKeyPrivacy = NULL;
            }
        }
    } else {
        if (hotKeyToggle) { UnregisterEventHotKey(hotKeyToggle); hotKeyToggle = NULL; }
        if (hotKeyPrivacy) { UnregisterEventHotKey(hotKeyPrivacy); hotKeyPrivacy = NULL; }
        if (hotKeyHandler) { RemoveEventHandler(hotKeyHandler); hotKeyHandler = NULL; }
    }
}
