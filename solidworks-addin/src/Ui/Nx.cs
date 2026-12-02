using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Markup;
using System.Windows.Media;

namespace HeliosVault.Ui
{
    /// <summary>
    /// The new look, in WPF. The colours are apps/desktop/src/next/styles/tokens.css, name
    /// for name; change them there first. Everything refers to them by resource name, so a
    /// theme change is one dictionary swapped and nothing is built again.
    /// </summary>
    internal static class Nx
    {
        private static readonly Dictionary<string, string> Light = new Dictionary<string, string>
        {
            { "content", "#FFFFFF" }, { "side", "#F5F2EE" }, { "insp", "#FAF8F6" }, { "well", "#F1EEEA" }, { "well2", "#E8E4DF" }, { "well3", "#DED9D3" },
            { "hover", "#F6F3F0" }, { "off", "#E6E0DA" }, { "float", "#FFFFFF" }, { "line", "#E7E2DC" }, { "line2", "#CFC8C0" }, { "edge", "#857D76" },
            { "ink", "#211D1A" }, { "ink2", "#655E58" }, { "glyph", "#7D756E" }, { "accent", "#8C1D40" }, { "accentHover", "#97294C" }, { "accentPress", "#741433" },
            { "row", "#8C1D40" }, { "rowEdge", "#00FFFFFF" }, { "rowInk2", "#F3D9E0" }, { "ring", "#211D1A" }, { "gold", "#F4B928" }, { "goldInk", "#3B2A00" }, { "goldEdge", "#9A6A00" },
            { "red", "#C22A1C" }, { "ok", "#1D7038" }, { "floatRing", "#24211D1A" }, { "segOn", "#FFFFFF" }, { "mkcut", "#FFFFFF" }, { "white", "#FFFFFF" },
            // The tokens themselves, thinned: the ground a verdict stands on.
            { "warn", "#9A6A00" }, { "okSoft", "#1F1D7038" }, { "goldSoft", "#38F4B928" }, { "redSoft", "#1CC22A1C" }, { "discInk", "#FFFFFF" }, { "thumb", "#F3F0EC" }, { "thumbEdge", "#0F000000" },
        };

        private static readonly Dictionary<string, string> Dark = new Dictionary<string, string>
        {
            { "content", "#1F1D1C" }, { "side", "#292624" }, { "insp", "#252321" }, { "well", "#2F2C2A" }, { "well2", "#3A3633" }, { "well3", "#46413D" },
            { "hover", "#282523" }, { "off", "#3F3A37" }, { "float", "#343130" }, { "line", "#35312E" }, { "line2", "#4A4541" }, { "edge", "#8E857E" },
            { "ink", "#F1EDEA" }, { "ink2", "#B3ABA4" }, { "glyph", "#8E857E" }, { "accent", "#9D3350" }, { "accentHover", "#A73E5B" }, { "accentPress", "#852B44" },
            { "row", "#852B44" }, { "rowEdge", "#38FFFFFF" }, { "rowInk2", "#F3D3DA" }, { "ring", "#F3E9DF" }, { "gold", "#F4B928" }, { "goldInk", "#3B2A00" }, { "goldEdge", "#00FFFFFF" },
            { "red", "#FF8A78" }, { "ok", "#66CC85" }, { "floatRing", "#24FFF0E1" }, { "segOn", "#46413D" }, { "mkcut", "#1F1D1C" }, { "white", "#FFFFFF" },
            { "warn", "#F4B928" }, { "okSoft", "#2666CC85" }, { "goldSoft", "#2EF4B928" }, { "redSoft", "#2EFF8A78" }, { "discInk", "#1F1D1C" }, { "thumb", "#37322F" }, { "thumbEdge", "#0DFFFFFF" },
        };

        /// <summary>In a picked row: white on garnet, whatever the theme.</summary>
        public static ResourceDictionary Picked(bool dark)
        {
            var from = dark ? Dark : Light;
            var d = new ResourceDictionary();
            foreach (var k in new[] { "ink", "red", "ok" }) d[k] = Brush("#FFFFFF");
            foreach (var k in new[] { "ink2", "glyph" }) d[k] = Brush(from["rowInk2"]);
            d["mkcut"] = Brush(from["row"]);
            d["line2"] = Brush("#73FFFFFF");
            return d;
        }

        public static ResourceDictionary Theme(bool dark)
        {
            var d = new ResourceDictionary();
            foreach (var kv in dark ? Dark : Light) d[kv.Key] = Brush(kv.Value);
            var text = (Color)ColorConverter.ConvertFromString((dark ? Dark : Light)["ink"]);
            d["shadow"] = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 20, ShadowDepth = 5, Direction = 270, Color = dark ? Colors.Black : text, Opacity = dark ? .5 : .16 };
            // --nx-stage: the light behind a part's picture.
            var stops = dark ? new[] { "#46403C", "#35302D", "#2B2826" } : new[] { "#FBF9F7", "#EFEBE6", "#E6E1DB" };
            var stage = new RadialGradientBrush { GradientOrigin = new Point(.62, .4), Center = new Point(.62, .4), RadiusX = .9, RadiusY = 1.2 };
            for (int i = 0; i < 3; i++) stage.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(stops[i]), new[] { 0, .55, 1 }[i]));
            stage.Freeze();
            d["stage"] = stage;
            foreach (var (key, rim) in new[] { ("patch", dark ? "#37322F" : "#F3F0EC"), ("stagePatch", stops[2]) })
            {
                var patch = new RadialGradientBrush { RadiusX = .5, RadiusY = .5 };
                patch.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(dark ? "#8F8780" : "#F3F0EC"), 0));
                patch.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(dark ? "#857D76" : "#F3F0EC"), .4));
                patch.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(rim), 1));
                patch.Freeze();
                d[key] = patch;
            }
            return d;
        }

        private static Brush Brush(string hex)
        {
            var b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
            b.Freeze();
            return b;
        }

        // The faces this Windows has: Segoe UI Variable is Windows 11, and WPF draws its
        // middle weights unevenly, so plain Segoe UI, as SolidWorks itself.
        public static readonly FontFamily Font = new FontFamily("Segoe UI");
        public const double Body = 13, Small = 12, Obj = 16;

        /// <summary>The colours and the styles of one theme.</summary>
        public static ResourceDictionary Build(bool dark)
        {
            if (Built[dark ? 1 : 0] != null) return Built[dark ? 1 : 0];
            var d = (ResourceDictionary)XamlReader.Parse(Styles);
            d.MergedDictionaries.Add(Theme(dark));
            return Built[dark ? 1 : 0] = d;
        }

        // Parsed once per look: a tooltip and a menu each wear it.
        private static readonly ResourceDictionary[] Built = new ResourceDictionary[2];

        public static T Res<T>(this T e, DependencyProperty p, string key) where T : FrameworkElement
        {
            e.SetResourceReference(p, key);
            return e;
        }

        private const string Styles = @"
<ResourceDictionary xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml'>
  <Style x:Key='focus'>
    <Setter Property='Control.Template'><Setter.Value><ControlTemplate>
      <Rectangle Margin='-2' RadiusX='6' RadiusY='6' StrokeThickness='2' Stroke='{DynamicResource ring}' SnapsToDevicePixels='True'/>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style x:Key='btnBase' TargetType='ButtonBase'>
    <Setter Property='FocusVisualStyle' Value='{StaticResource focus}'/>
    <Setter Property='Foreground' Value='{DynamicResource ink}'/>
    <Setter Property='Background' Value='{DynamicResource well2}'/>
    <Setter Property='FontWeight' Value='SemiBold'/>
    <Setter Property='Height' Value='28'/>
    <Setter Property='Padding' Value='12,0'/>
    <Setter Property='SnapsToDevicePixels' Value='True'/>
    <Setter Property='HorizontalContentAlignment' Value='Center'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ButtonBase'>
      <Border x:Name='b' Background='{TemplateBinding Background}' CornerRadius='4' Padding='{TemplateBinding Padding}'>
        <ContentPresenter VerticalAlignment='Center' HorizontalAlignment='{TemplateBinding HorizontalContentAlignment}'/>
      </Border>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style x:Key='btn' TargetType='Button' BasedOn='{StaticResource btnBase}'>
    <Style.Triggers>
      <Trigger Property='IsMouseOver' Value='True'><Setter Property='Background' Value='{DynamicResource well3}'/></Trigger>
      <Trigger Property='IsPressed' Value='True'><Setter Property='Background' Value='{DynamicResource line2}'/></Trigger>
      <Trigger Property='IsEnabled' Value='False'><Setter Property='Background' Value='{DynamicResource well}'/><Setter Property='Foreground' Value='{DynamicResource ink2}'/><Setter Property='FontWeight' Value='Normal'/></Trigger>
    </Style.Triggers>
  </Style>
  <Style x:Key='filled' TargetType='Button' BasedOn='{StaticResource btnBase}'>
    <Setter Property='Background' Value='{DynamicResource accent}'/>
    <Setter Property='Foreground' Value='{DynamicResource white}'/>
    <Setter Property='Padding' Value='14,0'/>
    <Style.Triggers>
      <Trigger Property='IsMouseOver' Value='True'><Setter Property='Background' Value='{DynamicResource accentHover}'/></Trigger>
      <Trigger Property='IsPressed' Value='True'><Setter Property='Background' Value='{DynamicResource accentPress}'/></Trigger>
      <Trigger Property='IsEnabled' Value='False'><Setter Property='Background' Value='{DynamicResource off}'/><Setter Property='Foreground' Value='{DynamicResource ink2}'/></Trigger>
    </Style.Triggers>
  </Style>
  <Style x:Key='danger' TargetType='Button' BasedOn='{StaticResource btn}'>
    <Setter Property='Foreground' Value='{DynamicResource red}'/>
  </Style>
  <Style x:Key='cmd' TargetType='Button' BasedOn='{StaticResource btnBase}'>
    <Setter Property='Background' Value='Transparent'/>
    <Setter Property='Height' Value='22'/>
    <Setter Property='Padding' Value='6,0'/>
    <Setter Property='Margin' Value='-6,0'/>
    <Style.Triggers>
      <Trigger Property='IsMouseOver' Value='True'><Setter Property='Background' Value='{DynamicResource well2}'/></Trigger>
      <Trigger Property='IsPressed' Value='True'><Setter Property='Background' Value='{DynamicResource well3}'/></Trigger>
      <Trigger Property='IsEnabled' Value='False'><Setter Property='Foreground' Value='{DynamicResource ink2}'/><Setter Property='FontWeight' Value='Normal'/></Trigger>
    </Style.Triggers>
  </Style>
  <Style x:Key='tool' TargetType='Button' BasedOn='{StaticResource btnBase}'>
    <Setter Property='Background' Value='Transparent'/>
    <Setter Property='Foreground' Value='{DynamicResource ink2}'/>
    <Setter Property='Width' Value='28'/>
    <Setter Property='Padding' Value='0'/>
    <Style.Triggers>
      <Trigger Property='IsMouseOver' Value='True'><Setter Property='Background' Value='{DynamicResource well}'/></Trigger>
      <Trigger Property='IsPressed' Value='True'><Setter Property='Background' Value='{DynamicResource well2}'/><Setter Property='Foreground' Value='{DynamicResource ink}'/></Trigger>
      <Trigger Property='IsEnabled' Value='False'><Setter Property='Opacity' Value='.45'/></Trigger>
    </Style.Triggers>
  </Style>
  <Style x:Key='pressrow' TargetType='Button' BasedOn='{StaticResource btnBase}'>
    <Setter Property='Background' Value='Transparent'/>
    <Setter Property='Height' Value='Auto'/>
    <Setter Property='FontWeight' Value='Normal'/>
    <Setter Property='Padding' Value='8,0'/>
    <Setter Property='HorizontalContentAlignment' Value='Stretch'/>
    <Style.Triggers>
      <Trigger Property='IsMouseOver' Value='True'><Setter Property='Background' Value='{DynamicResource hover}'/></Trigger>
      <Trigger Property='IsPressed' Value='True'><Setter Property='Background' Value='{DynamicResource well2}'/></Trigger>
    </Style.Triggers>
  </Style>
  <Style x:Key='seg' TargetType='RadioButton' BasedOn='{StaticResource btnBase}'>
    <Setter Property='Background' Value='Transparent'/>
    <Setter Property='Foreground' Value='{DynamicResource ink2}'/>
    <Setter Property='Height' Value='24'/>
    <Setter Property='Padding' Value='4,0'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='RadioButton'>
      <Border x:Name='b' Background='{TemplateBinding Background}' CornerRadius='3' Padding='{TemplateBinding Padding}' BorderThickness='1' BorderBrush='Transparent'>
        <ContentPresenter VerticalAlignment='Center' HorizontalAlignment='Center'/>
      </Border>
      <ControlTemplate.Triggers>
        <Trigger Property='IsChecked' Value='True'><Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource line2}'/></Trigger>
      </ControlTemplate.Triggers>
    </ControlTemplate></Setter.Value></Setter>
    <Style.Triggers>
      <Trigger Property='IsMouseOver' Value='True'><Setter Property='Foreground' Value='{DynamicResource ink}'/></Trigger>
      <Trigger Property='IsChecked' Value='True'><Setter Property='Background' Value='{DynamicResource segOn}'/><Setter Property='Foreground' Value='{DynamicResource ink}'/></Trigger>
    </Style.Triggers>
  </Style>
  <Style TargetType='TextBox'>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Foreground' Value='{DynamicResource ink}'/>
    <Setter Property='CaretBrush' Value='{DynamicResource ink}'/>
    <Setter Property='SelectionBrush' Value='{DynamicResource accent}'/>
    <Setter Property='Background' Value='{DynamicResource content}'/>
    <Setter Property='Padding' Value='6,0'/>
    <Setter Property='MinHeight' Value='28'/>
    <Setter Property='VerticalContentAlignment' Value='Center'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='TextBox'>
      <Grid>
        <Border x:Name='b' Background='{TemplateBinding Background}' CornerRadius='4' BorderThickness='1' BorderBrush='{DynamicResource edge}' SnapsToDevicePixels='True'/>
        <Border x:Name='f' CornerRadius='4' BorderThickness='2' BorderBrush='{DynamicResource ring}' Visibility='Collapsed'/>
        <ScrollViewer x:Name='PART_ContentHost' Margin='1' Padding='{TemplateBinding Padding}' VerticalAlignment='{TemplateBinding VerticalContentAlignment}'/>
      </Grid>
      <ControlTemplate.Triggers>
        <Trigger Property='IsKeyboardFocused' Value='True'><Setter TargetName='f' Property='Visibility' Value='Visible'/></Trigger>
        <Trigger Property='Tag' Value='soft'><Setter TargetName='b' Property='BorderThickness' Value='0'/><Setter TargetName='b' Property='Background' Value='{DynamicResource well}'/></Trigger>
      </ControlTemplate.Triggers>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style x:Key='scrollthumb' TargetType='Thumb'>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Thumb'>
      <Border x:Name='t' Background='{DynamicResource glyph}' Opacity='.6' CornerRadius='3' Margin='3,0'/>
      <ControlTemplate.Triggers>
        <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='t' Property='Opacity' Value='1'/><Setter TargetName='t' Property='Margin' Value='2,0'/></Trigger>
        <Trigger Property='IsDragging' Value='True'><Setter TargetName='t' Property='Opacity' Value='1'/><Setter TargetName='t' Property='Margin' Value='2,0'/></Trigger>
      </ControlTemplate.Triggers>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style x:Key='blank' TargetType='RepeatButton'>
    <Setter Property='Focusable' Value='False'/><Setter Property='IsTabStop' Value='False'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='RepeatButton'><Border Background='Transparent'/></ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style TargetType='ScrollBar'>
    <Setter Property='Width' Value='12'/><Setter Property='MinWidth' Value='12'/>
    <Setter Property='Background' Value='Transparent'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ScrollBar'>
      <Grid Background='{TemplateBinding Background}'>
        <Track x:Name='PART_Track' IsDirectionReversed='True' Margin='0,2'>
          <Track.DecreaseRepeatButton><RepeatButton Style='{StaticResource blank}' Command='ScrollBar.PageUpCommand'/></Track.DecreaseRepeatButton>
          <Track.IncreaseRepeatButton><RepeatButton Style='{StaticResource blank}' Command='ScrollBar.PageDownCommand'/></Track.IncreaseRepeatButton>
          <Track.Thumb><Thumb Style='{StaticResource scrollthumb}' MinHeight='32'/></Track.Thumb>
        </Track>
      </Grid>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style TargetType='ScrollViewer'>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ScrollViewer'>
      <Grid>
        <Grid.ColumnDefinitions><ColumnDefinition/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
        <ScrollContentPresenter x:Name='PART_ScrollContentPresenter' CanContentScroll='{TemplateBinding CanContentScroll}' Margin='{TemplateBinding Padding}'/>
        <ScrollBar x:Name='PART_VerticalScrollBar' Grid.Column='1' Maximum='{TemplateBinding ScrollableHeight}' ViewportSize='{TemplateBinding ViewportHeight}' Visibility='{TemplateBinding ComputedVerticalScrollBarVisibility}' Value='{Binding VerticalOffset, Mode=OneWay, RelativeSource={RelativeSource TemplatedParent}}'/>
      </Grid>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style TargetType='ListBox'>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='Background' Value='Transparent'/>
    <Setter Property='BorderThickness' Value='0'/>
    <Setter Property='Foreground' Value='{DynamicResource ink}'/>
    <Setter Property='ScrollViewer.HorizontalScrollBarVisibility' Value='Disabled'/>
    <Setter Property='ScrollViewer.CanContentScroll' Value='True'/>
    <Setter Property='VirtualizingPanel.IsVirtualizing' Value='True'/>
    <Setter Property='VirtualizingPanel.ScrollUnit' Value='Pixel'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ListBox'>
      <ScrollViewer Focusable='False' CanContentScroll='True'><ItemsPresenter/></ScrollViewer>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style TargetType='ListBoxItem'>
    <Setter Property='FocusVisualStyle' Value='{x:Null}'/>
    <Setter Property='HorizontalContentAlignment' Value='Stretch'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ListBoxItem'>
      <Grid Background='Transparent'>
        <Border x:Name='b' CornerRadius='4' Margin='4,0' BorderThickness='1' BorderBrush='Transparent' SnapsToDevicePixels='True'/>
        <ContentPresenter/>
      </Grid>
      <ControlTemplate.Triggers>
        <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource hover}'/></Trigger>
        <Trigger Property='IsSelected' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource off}'/></Trigger>
        <MultiTrigger><MultiTrigger.Conditions><Condition Property='IsSelected' Value='True'/><Condition Property='Selector.IsSelectionActive' Value='True'/></MultiTrigger.Conditions>
          <Setter TargetName='b' Property='Background' Value='{DynamicResource row}'/><Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource rowEdge}'/></MultiTrigger>
        <MultiTrigger><MultiTrigger.Conditions><Condition Property='IsKeyboardFocused' Value='True'/><Condition Property='IsSelected' Value='False'/></MultiTrigger.Conditions>
          <Setter TargetName='b' Property='BorderBrush' Value='{DynamicResource ring}'/></MultiTrigger>
      </ControlTemplate.Triggers>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style TargetType='ContextMenu'>
    <Setter Property='HasDropShadow' Value='False'/>
    <Setter Property='OverridesDefaultStyle' Value='True'/>
    <Setter Property='Foreground' Value='{DynamicResource ink}'/>
    <Setter Property='FontFamily' Value='Segoe UI'/><Setter Property='FontSize' Value='13'/>
    <Setter Property='TextOptions.TextFormattingMode' Value='Display'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ContextMenu'>
      <Border Margin='0,0,10,12' Background='{DynamicResource float}' BorderBrush='{DynamicResource line2}' BorderThickness='1' CornerRadius='6' Padding='4' Effect='{DynamicResource shadow}'>
        <StackPanel IsItemsHost='True' KeyboardNavigation.DirectionalNavigation='Cycle'/>
      </Border>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style TargetType='MenuItem'>
    <Setter Property='OverridesDefaultStyle' Value='True'/>
    <Setter Property='Foreground' Value='{DynamicResource ink}'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='MenuItem'>
      <Border x:Name='b' CornerRadius='4' Padding='8,0' MinHeight='28' Background='Transparent'>
        <Grid>
          <Grid.ColumnDefinitions><ColumnDefinition Width='18'/><ColumnDefinition/></Grid.ColumnDefinitions>
          <Path x:Name='c' Visibility='Collapsed' Data='M2,7 L5,10 L11,3' Stroke='{TemplateBinding Foreground}' StrokeThickness='1.6' StrokeStartLineCap='Round' StrokeEndLineCap='Round' VerticalAlignment='Center' HorizontalAlignment='Left'/>
          <ContentPresenter Grid.Column='1' ContentSource='Header' VerticalAlignment='Center' RecognizesAccessKey='False'/>
        </Grid>
      </Border>
      <ControlTemplate.Triggers>
        <Trigger Property='IsChecked' Value='True'><Setter TargetName='c' Property='Visibility' Value='Visible'/></Trigger>
        <Trigger Property='IsHighlighted' Value='True'><Setter TargetName='b' Property='Background' Value='{DynamicResource row}'/><Setter Property='Foreground' Value='{DynamicResource white}'/></Trigger>
        <Trigger Property='IsEnabled' Value='False'><Setter Property='Foreground' Value='{DynamicResource ink2}'/><Setter Property='Opacity' Value='.7'/></Trigger>
      </ControlTemplate.Triggers>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style x:Key='{x:Static MenuItem.SeparatorStyleKey}' TargetType='Separator'>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Separator'><Border Height='1' Margin='8,4' Background='{DynamicResource line2}'/></ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style TargetType='ToolTip'>
    <Setter Property='OverridesDefaultStyle' Value='True'/>
    <Setter Property='HasDropShadow' Value='False'/>
    <Setter Property='Foreground' Value='{DynamicResource ink}'/>
    <Setter Property='FontFamily' Value='Segoe UI'/><Setter Property='FontSize' Value='12'/>
    <Setter Property='MaxWidth' Value='300'/>
    <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ToolTip'>
      <Border Background='{DynamicResource float}' BorderBrush='{DynamicResource line2}' BorderThickness='1' CornerRadius='4' Padding='8,4'>
        <ContentPresenter><ContentPresenter.Resources><Style TargetType='TextBlock'><Setter Property='TextWrapping' Value='Wrap'/></Style></ContentPresenter.Resources></ContentPresenter>
      </Border>
    </ControlTemplate></Setter.Value></Setter>
  </Style>
</ResourceDictionary>";
    }
}
