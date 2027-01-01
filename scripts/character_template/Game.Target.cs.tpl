// level-whitebox 测试角色工程模板（由 new_project.py 生成，勿手改）
using UnrealBuildTool;
using System.Collections.Generic;

public class __WB_MODULE__Target : TargetRules
{
	public __WB_MODULE__Target(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.V8;
		IncludeOrderVersion = EngineIncludeOrderVersion.Unreal5_9;
		ExtraModuleNames.Add("__WB_MODULE__");
	}
}
